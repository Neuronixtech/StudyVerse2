// Photon Exam Phase 6D over HTTP and PostgreSQL: finalizing papers of every method,
// what stops it, what stays frozen afterwards, archiving, copies, the library's
// filters, the record of used questions, who may see what, and the database's own rules.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { PrismaService } from "../src/database/prisma.service.js";
import { canonicalJson, sha256 } from "../src/questions/question-content.js";
import {
  connectAsApp,
  connectAsMigrator,
  expectAccepted,
  expectRefused,
  inRollback,
  waitUntilBlocked,
} from "./support/db.js";
import { body, examFixture, many, tag, type Json, type Place } from "./support/exam.js";

type Pin = { revisionId: string; itemId: string; generationId?: string | null };
type Paper = {
  id: string;
  edit: number;
  status: string;
  digest: string;
  title: string;
  method: string;
  institutionName: string;
  logo: { id: string } | null;
  footer: string | null;
  finalizedAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
  presented: number;
  total: number;
  changes: string[];
  template: { versionId: string; name: string; number: number; offered: boolean } | null;
  version: { state: string; offerings: { id: string; label: string }[] };
  passages: Record<string, Json>;
  sections: {
    title: string;
    questions: { itemId: string; revisionId: string; excerpt: string; content: Json | null }[];
  }[];
};
type Row = { id: string; title: string; status: string; updatedAt: string };
type Copy = { id: string; edit: number; unavailable: number; templateDropped: boolean };

const base = "institution/papers";
const section = (title: string, questions: Json[] = [], more: Json = {}) => ({
  title,
  instructions: "",
  marks: 400,
  negative: 100,
  questions,
  ...more,
});
const pins = (list: Pin[], more: Json = {}) =>
  list.map(({ revisionId, generationId }) => ({ revisionId, generationId, ...more }));
/** What the editor sends to save a stored paper again. */
const resend = (p: Paper & Record<string, unknown>, more: Json = {}) => ({
  title: p.title,
  subtitle: p.subtitle,
  categoryId: p.categoryId,
  versionId: p.versionId,
  subjects: p.subjects,
  examDate: p.examDate,
  minutes: p.minutes,
  instructions: p.instructions,
  sections: p.sections.map(({ questions, ...s }) => ({
    ...section(s.title),
    ...Object.fromEntries(Object.entries(s).filter(([key]) => key !== "position")),
    questions: pins(questions),
  })),
  expectedEdit: p.edit,
  ...more,
});

const draft = (at: Place, sections: Json[], more: Json = {}) => ({
  categoryId: at.categoryId,
  versionId: at.versionId,
  title: "Unit test " + tag(),
  subtitle: "Class XII",
  subjects: [],
  examDate: "2027-02-14",
  minutes: 45,
  instructions: "Answer as directed.",
  expectedEdit: 0,
  sections,
  ...more,
});
const prose = (value: string) => ({
  v: 1,
  blocks: [{ kind: "paragraph", children: [{ kind: "text", text: value }] }],
});
const code = (response: { body: unknown }) => body<{ code: string }>(response).code;
// Statements for the database's own rules; $1 is the paper.
const setPaper = (what: string) => `UPDATE exam_papers SET ${what} WHERE id = $1`;
const usage = (
  more = "",
) => `INSERT INTO question_usages (paper_id, item_id, revision_id, institution_id, used_at)
  SELECT q.paper_id, q.item_id, q.revision_id, p.institution_id, coalesce(p.finalized_at, now())
    FROM paper_placements q JOIN exam_papers p ON p.id = q.paper_id WHERE q.paper_id = $1 ${more}`;

describe("Finalizing and managing papers", () => {
  let db: PrismaService;
  let owner: string;
  let ownerId: string;
  const {
    current,
    api,
    institution,
    staff,
    cancel,
    revoke,
    place,
    questions,
    shared,
    supersede,
    withdraw,
  } = examFixture();
  type Institution = Awaited<ReturnType<typeof institution>>;

  beforeAll(() => {
    ({ db, owner, ownerId } = current());
  });

  const create = async (cookie: string, payload: Json) =>
    body<{ id: string; edit: number; issues: string[] }>(
      await api("post", base, cookie, payload).expect(201),
    );
  const read = async (cookie: string, id: string) =>
    body<Paper & Record<string, unknown>>(await api("get", `${base}/${id}`, cookie).expect(200));
  const confirm = (cookie: string, p: Pick<Paper, "id" | "edit" | "digest">, more: Json = {}) =>
    api("post", `${base}/${p.id}/finalize`, cookie, {
      expectedEdit: p.edit,
      digest: p.digest,
      ...more,
    });
  const finalize = async (cookie: string, id: string) => {
    const preview = await read(cookie, id);
    await confirm(cookie, preview).expect(200);
    return preview;
  };
  /** Each request to duplicate carries a key of its own unless one is given. */
  const act = (
    cookie: string | undefined,
    id: string,
    action: string,
    requestKey: string = randomUUID(),
  ) =>
    api(
      "post",
      `${base}/${id}/${action}`,
      cookie,
      action === "duplicate" ? { requestKey } : undefined,
    );
  const listed = async (cookie: string, query = "") =>
    body<{ items: Row[]; total: number }>(await api("get", base + query, cookie).expect(200));
  const usages = (paperId: string) =>
    db.questionUsage.findMany({ where: { paperId }, orderBy: { itemId: "asc" } });
  const events = (targetId: string, action: string) =>
    db.auditLog.count({ where: { targetId, action } });
  /** An institution with a paper of three questions in one section. */
  async function simple(n = 3) {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = await questions(at, many(n));
    const { id } = await create(a.cookie, draft(at, [section("Part A", pins(list))]));
    return { at, a, list, id };
  }
  /** Nothing of a finalization exists. */
  async function expectDraft(id: string, edit = 1) {
    expect(
      await db.examPaper.findUniqueOrThrow({
        where: { id },
        select: { status: true, edit: true, finalizedAt: true, snapshot: true, usages: true },
      }),
    ).toEqual({ status: "DRAFT", edit, finalizedAt: null, snapshot: null, usages: [] });
    expect(await events(id, "paper.finalize")).toBe(0);
  }
  /** A published template of two easy questions, worth one mark each. */
  async function template(at: Place) {
    const admin = "admin/blueprints";
    const content = {
      description: "",
      source: "Fixture pattern",
      subjects: [],
      minutes: 45,
      instructions: "Answer as directed.",
      maximum: 200,
      sections: [
        {
          title: "Part A",
          instructions: "",
          marks: 100,
          negative: 0,
          rules: [{ count: 2, difficulty: { EASY: 2, MEDIUM: 0, HARD: 0 } }],
        },
      ],
    };
    const publish = async (made: { id: string; edit: number }) => {
      const saved = body<{ id: string; edit: number }>(
        await api("put", `${admin}/versions/${made.id}`, owner, {
          ...content,
          expectedEdit: made.edit,
        }).expect(200),
      );
      return body<{
        id: string;
        edit: number;
        number: number;
        digest: string;
        blueprint: { id: string; name: string };
      }>(
        await api("post", `${admin}/versions/${made.id}/publish`, owner, {
          expectedEdit: saved.edit,
        }).expect(200),
      );
    };
    const v1 = await publish(
      body(
        await api("post", admin, owner, {
          name: "Template " + tag(),
          categoryId: at.categoryId,
          versionId: at.versionId,
        }).expect(201),
      ),
    );
    const replace = async () => {
      const { edit } = body<{ edit: number }>(
        await api("get", `${admin}/${v1.blueprint.id}`, owner).expect(200),
      );
      return publish(
        body(
          await api("post", `${admin}/${v1.blueprint.id}/versions`, owner, {
            fromId: v1.id,
            expectedEdit: edit,
          }).expect(201),
        ),
      );
    };
    const start = (list: Pin[], more: Json = {}) =>
      draft(at, [{ ...content.sections[0], questions: pins(list) }], {
        blueprintVersionId: v1.id,
        instructions: content.instructions,
        ...more,
      });
    return { v1, replace, start };
  }

  it("freezes a manual paper exactly as previewed, and records each question once", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const single = await questions(at, many(4));
    const group = await shared(at, many(2));
    const { id } = await create(
      a.cookie,
      draft(
        at,
        [
          section("Part A", pins(single.slice(0, 2)), { instructions: "All." }),
          section("Part B", [...pins(group), ...pins(single.slice(2))], {
            marks: 300,
            negative: 0,
            answerCount: 3,
          }),
        ],
        { maximum: 1700, subjects: [at.offerings[0].id] },
      ),
    );
    const preview = await read(a.cookie, id);
    expect(preview).toMatchObject({
      status: "DRAFT",
      finalizedAt: null,
      logo: null,
      footer: null,
      presented: 6,
      total: 1700,
    });
    expect(preview.digest).toMatch(/^[0-9a-f]{64}$/);
    // Reading and previewing record nothing.
    expect(await usages(id)).toEqual([]);

    const done = body<Paper>(await confirm(a.cookie, preview).expect(200));
    expect(done).toEqual({
      id,
      edit: 1,
      status: "FINAL",
      digest: preview.digest,
      finalizedAt: expect.any(String),
      archivedAt: null,
    });
    const final = await read(a.cookie, id);
    expect(final).toEqual({
      ...preview,
      status: "FINAL",
      finalizedAt: done.finalizedAt,
      updatedAt: final.updatedAt,
      version: { ...preview.version, offerings: [preview.version.offerings[0]] },
      sections: preview.sections.map((s) => ({
        ...s,
        questions: s.questions.map((q) => ({ ...q, excerpt: "" })),
      })),
    });
    expect(final.sections.flatMap((s) => s.questions.map((q) => q.revisionId))).toEqual(
      [...single.slice(0, 2), ...group, ...single.slice(2)].map((q) => q.revisionId),
    );

    // The digest can be checked again from what is stored.
    const { content, digest } = await db.paperSnapshot.findUniqueOrThrow({
      where: { paperId: id },
    });
    expect(sha256(canonicalJson(content))).toBe(digest);
    expect(await usages(id)).toEqual(
      [...single, ...group]
        .toSorted((x, y) => (x.itemId < y.itemId ? -1 : 1))
        .map(({ itemId, revisionId }) => ({
          paperId: id,
          itemId,
          revisionId,
          institutionId: a.id,
          usedAt: new Date(done.finalizedAt!),
        })),
    );
    const log = await db.auditLog.findFirstOrThrow({
      where: { targetId: id, action: "paper.finalize" },
    });
    expect(log).toMatchObject({
      actorUserId: a.userId,
      metadata: { edit: 1, digest, presented: 6 },
    });
  });

  it("shows no answer, solution or revision digest, before or after", async () => {
    const { a, id } = await simple();
    const before = JSON.stringify(await finalize(a.cookie, id));
    const after = JSON.stringify(await read(a.cookie, id));
    const { content } = await db.paperSnapshot.findUniqueOrThrow({ where: { paperId: id } });
    for (const text of [before, after, JSON.stringify(content)]) {
      expect(text).toContain("Explain");
      expect(text).not.toMatch(/SECRET-SOLUTION|solution|"answer"|authorId/);
      // Covers the answer, so anyone could test guesses against it.
      expect(text).not.toContain("a".repeat(64));
    }
  });

  it("freezes a randomly drawn paper with the draw that chose its questions", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    await questions(at, many(12));
    const rules = [{ count: 5 }];
    const outcome = body<{ id: string; sections: { questions: Pin[] }[] }>(
      await api("post", base + "/draws", a.cookie, {
        requestKey: randomUUID(),
        categoryId: at.categoryId,
        versionId: at.versionId,
        subjects: [],
        sections: [{ questions: [], rules }],
      }).expect(200),
    );
    const chosen = outcome.sections[0].questions;
    const { id } = await create(a.cookie, draft(at, [section("Drawn", pins(chosen), { rules })]));
    await finalize(a.cookie, id);
    const final = await read(a.cookie, id);
    expect(final).toMatchObject({
      status: "FINAL",
      method: "RANDOM",
      sections: [
        {
          rules: [{ count: 5 }],
          questions: chosen.map(({ revisionId }) => ({ revisionId, generationId: outcome.id })),
        },
      ],
    });
    expect((await usages(id)).map((u) => u.itemId)).toEqual(chosen.map((q) => q.itemId).toSorted());
    // The recorded draw cannot be cleaned up while the paper refers to it.
    await expect(db.paperGeneration.delete({ where: { id: outcome.id } })).rejects.toThrow();
  });

  it("freezes the template version and what was customized, whatever replaces it", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = await questions(at, many(3));
    const { v1, replace, start } = await template(at);
    // One question short of the template: refused, although the paper adds up.
    const short = await create(a.cookie, start(list.slice(0, 1)));
    const refused = await confirm(a.cookie, await read(a.cookie, short.id)).expect(409);
    expect(refused.body).toMatchObject({
      code: "incomplete",
      errors: [{ messages: ["Part A has 1 of 2 questions."] }],
    });
    const { id } = await create(a.cookie, start(list.slice(0, 2), { minutes: 60 }));
    const untouched = await create(a.cookie, start(list.slice(0, 2)));
    await finalize(a.cookie, id);
    await finalize(a.cookie, untouched.id);
    const v2 = await replace();
    expect(v2.number).toBe(2);
    await db.examBlueprint.update({
      where: { id: v1.blueprint.id },
      data: { name: "Renamed " + tag() },
    });
    expect(await read(a.cookie, id)).toMatchObject({
      method: "EXPERT",
      changes: ["DURATION"],
      minutes: 60,
      template: {
        versionId: v1.id,
        name: v1.blueprint.name,
        number: 1,
        digest: v1.digest,
        offered: false,
      },
    });
    expect(await read(a.cookie, untouched.id)).toMatchObject({ method: "EXPERT", changes: [] });
    expect(
      await db.auditLog.findFirstOrThrow({ where: { targetId: id, action: "paper.finalize" } }),
    ).toMatchObject({ metadata: { blueprintVersionId: v1.id, changes: ["DURATION"] } });
  });

  it("refuses an incomplete paper with every reason, and changes nothing", async () => {
    const { at, a, list, id: complete } = await simple(4);
    const cases: [Json, string[]][] = [
      [draft(at, [section("A", pins(list))], { title: " " }), ["Enter an examination title."]],
      [draft(at, []), ["Add a section."]],
      [
        draft(at, [section("A", pins(list.slice(0, 1))), section(" ")]),
        ["Name section 2.", "Add more questions to Section 2."],
      ],
      [draft(at, [section("A", pins(list), { answerCount: 5 })]), ["Add more questions to A."]],
    ];
    for (const [payload, reasons] of cases) {
      const { id } = await create(a.cookie, payload);
      const refused = await confirm(a.cookie, await read(a.cookie, id)).expect(409);
      expect(refused.body).toMatchObject({ code: "incomplete" });
      expect(
        body<{ errors: { messages: string[] }[] }>(refused).errors.flatMap((e) => e.messages),
      ).toEqual(reasons);
      await expectDraft(id);
    }

    // Questions withdrawn or replaced since the paper was saved.
    await withdraw(list[1]);
    await supersede(list[3]);
    const preview = await read(a.cookie, complete);
    expect(preview.sections[0].questions.map((q) => q.content !== null)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    const gone = await confirm(a.cookie, preview).expect(409);
    expect(gone.body).toMatchObject({
      code: "incomplete",
      errors: [{ messages: ["Replace the questions that are no longer eligible: 2, 4."] }],
    });
    await db.syllabusVersion.update({
      where: { id: at.versionId },
      data: { state: "RETIRED", retiredAt: new Date() },
    });
    const retired = await confirm(a.cookie, await read(a.cookie, complete)).expect(409);
    expect(JSON.stringify(retired.body)).toContain("syllabus edition of this paper is no longer");
    await expectDraft(complete);
  });

  it("refuses a paper with text that cannot be printed, says where, and reveals no answer", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = await questions(at, [
      { text: "α-decay: ²³⁸U → ²³⁴Th + ⁴He, E ≈ 4.27 MeV, 6.02 × 10²³ mol⁻¹, 𝑥 ∈ ℝ, ΔH° = −92 kJ" },
      { text: "प्रकाश संश्लेषण क्या है?", language: "hi" },
      { solution: "SECRET ದ್ಯುತಿಸಂಶ್ಲೇಷಣೆ" },
      { answer: { v: 1, kind: "descriptive", guide: prose("SECRET उत्तर") } },
    ]);
    const { id } = await create(
      a.cookie,
      draft(
        at,
        [section("Part A", pins(list.slice(0, 2))), section("Part B", pins(list.slice(2)))],
        {
          subtitle: "कक्षा XII",
        },
      ),
    );
    // The page learns the numbers of the questions, and nothing of their answers.
    const preview = await read(a.cookie, id);
    expect(preview.unprintableQuestions).toEqual([3, 4]);
    expect(JSON.stringify(preview)).not.toContain("SECRET");

    const refused = await confirm(a.cookie, preview).expect(409);
    expect(code(refused)).toBe("incomplete");
    const why = "There is text in another language, or a symbol that cannot be printed, in";
    expect(
      body<{ errors: { messages: string[] }[] }>(refused).errors.flatMap((e) => e.messages),
    ).toEqual([
      `${why} the subtitle. Papers are printed in English only. Change it there.`,
      `${why} question 2. Papers are printed in English only. Replace or remove the question.`,
      `${why} the answer or solution of questions 3 and 4. Papers are printed in English only. Replace or remove the questions.`,
    ]);
    expect(JSON.stringify(refused.body)).not.toMatch(/SECRET|[\u0900-\u0dff]/);
    await expectDraft(id);

    // It stays an ordinary draft: saved again without those questions, it is finalized.
    const [english] = await questions(at, many(1));
    const saved = body<{ edit: number }>(
      await api("put", `${base}/${id}`, a.cookie, {
        ...resend(preview, { subtitle: "Class XII" }),
        sections: [section("Part A", pins([list[0], english]))],
      }).expect(200),
    );
    expect(saved.edit).toBe(2);
    const corrected = await finalize(a.cookie, id);
    expect(corrected.unprintableQuestions).toEqual([]);
    expect(await usages(id)).toHaveLength(2);
    // The bank still offers every question that a paper cannot print.
    expect(
      await db.questionSearch.count({ where: { itemId: { in: list.map((q) => q.itemId) } } }),
    ).toBe(4);
  });

  it("refuses a formula that writes a character by its number, in a question or a solution", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = await questions(at, [
      { latex: '\\char"0939' },
      { solutionLatex: "\\text{\\@char{2361}}" },
      { latex: "\\frac{1}{2} \\minuso x" },
    ]);
    const { id } = await create(a.cookie, draft(at, [section("Part A", pins(list))]));
    const preview = await read(a.cookie, id);
    expect(preview.unprintableQuestions).toEqual([2]);
    const refused = await confirm(a.cookie, preview).expect(409);
    const said = JSON.stringify(refused.body);
    expect(code(refused)).toBe("incomplete");
    expect(said).toContain("in question 1.");
    expect(said).toContain("in the answer or solution of question 2.");
    expect(said).not.toContain("@char");
    await expectDraft(id);
  });

  it("refuses a paper whose institution has a name that cannot be printed", async () => {
    const { a, id } = await simple();
    await db.institution.update({ where: { id: a.id }, data: { name: "ಶಾಲೆ" } });
    const refused = await confirm(a.cookie, await read(a.cookie, id)).expect(409);
    expect(JSON.stringify(refused.body)).toContain("in the institution's name.");
    await expectDraft(id);
  });

  it("refuses to freeze anything that is not what was previewed", async () => {
    const { a, list, id } = await simple();
    const preview = await read(a.cookie, id);
    // Saved again in another tab.
    await api("put", `${base}/${id}`, a.cookie, resend(preview, { title: "Changed" })).expect(200);
    expect(code(await confirm(a.cookie, preview).expect(409))).toBe("edit_conflict");
    // The right edit with an old digest, as a client that reloads only the number would send.
    expect(code(await confirm(a.cookie, preview, { expectedEdit: 2 }).expect(409))).toBe(
      "stale_preview",
    );
    // The paper is unchanged, but what it prints is not.
    const latest = await read(a.cookie, id);
    const { name } = await db.institution.findUniqueOrThrow({ where: { id: a.id } });
    await db.institution.update({ where: { id: a.id }, data: { name: name + " II" } });
    expect(code(await confirm(a.cookie, latest).expect(409))).toBe("stale_preview");
    await expectDraft(id, 2);
    // A question replaced after the preview is caught as well.
    const renamed = await read(a.cookie, id);
    expect(renamed).toMatchObject({ edit: 2, institutionName: name + " II" });
    await supersede(list[0]);
    expect(code(await confirm(a.cookie, renamed).expect(409))).toBe("incomplete");
    await expectDraft(id, 2);
    for (const wrong of [{ digest: "x" }, { digest: null }, { expectedEdit: 0 }, { extra: 1 }])
      await confirm(a.cookie, renamed, wrong).expect(400);
    // The refusals above did not lock anything: the reviewed paper can be finalized.
    const other = await simple();
    await finalize(other.a.cookie, other.id);
  });

  it("keeps a finalized paper as it was, whatever happens to what it was made from", async () => {
    const { at, a, list, id } = await simple();
    await finalize(a.cookie, id);
    const before = await read(a.cookie, id);
    await supersede(list[0]);
    await withdraw(list[1]);
    await db.institution.update({ where: { id: a.id }, data: { name: "Renamed " + tag() } });
    await db.examCategory.update({
      where: { id: at.categoryId },
      data: { name: "Renamed " + tag() },
    });
    await db.syllabusVersion.update({
      where: { id: at.versionId },
      data: { state: "RETIRED", retiredAt: new Date() },
    });
    const { syllabusId } = await db.syllabusVersion.findUniqueOrThrow({
      where: { id: at.versionId },
    });
    await db.syllabus.update({ where: { id: syllabusId }, data: { name: "Renamed " + tag() } });
    expect(await read(a.cookie, id)).toEqual({
      ...before,
      version: { ...before.version, state: "RETIRED" },
    });
    // Neither saving nor discarding reaches it, with the right edit or not.
    expect(code(await api("put", `${base}/${id}`, a.cookie, resend(before)).expect(409))).toBe(
      "paper_finalized",
    );
    for (const expectedEdit of [before.edit, before.edit + 1])
      expect(
        code(await api("post", `${base}/${id}/discard`, a.cookie, { expectedEdit }).expect(409)),
      ).toBe("paper_finalized");
    expect((await read(a.cookie, id)).digest).toBe(before.digest);
  });

  it("finalizes once, however often and however concurrently it is asked", async () => {
    const { a, id } = await simple();
    const preview = await read(a.cookie, id);
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => confirm(a.cookie, preview).then((r) => r)),
    );
    expect(answers.map((r) => r.status)).toEqual(Array.from({ length: 6 }, () => 200));
    expect(new Set(answers.map((r) => JSON.stringify(r.body))).size).toBe(1);
    // A repeat after the answer was lost, also once the paper was archived.
    expect((await confirm(a.cookie, preview).expect(200)).body).toEqual(answers[0].body);
    await act(a.cookie, id, "archive").expect(200);
    expect((await confirm(a.cookie, preview).expect(200)).body).toMatchObject({
      status: "ARCHIVED",
      finalizedAt: body<Paper>(answers[0]).finalizedAt,
    });
    expect(await usages(id)).toHaveLength(3);
    expect(await events(id, "paper.finalize")).toBe(1);
    // Confirming other content is not a repeat.
    expect(code(await confirm(a.cookie, preview, { digest: "0".repeat(64) }).expect(409))).toBe(
      "paper_finalized",
    );
  });

  it("lets a save or the finalization win, never a mixture", async () => {
    for (let round = 0; round < 4; round++) {
      const { a, id } = await simple();
      const preview = await read(a.cookie, id);
      const save = api("put", `${base}/${id}`, a.cookie, resend(preview, { title: "Late" }));
      const [saved, done] = await Promise.all([
        save.then((r) => r),
        confirm(a.cookie, preview).then((r) => r),
      ]);
      const after = await read(a.cookie, id);
      if (done.status === 200) {
        expect([saved.status, code(saved)]).toEqual([409, "paper_finalized"]);
        expect(after).toMatchObject({ status: "FINAL", edit: 1, title: preview.title });
        expect(after.digest).toBe(preview.digest);
      } else {
        expect([saved.status, done.status, code(done)]).toEqual([200, 409, "edit_conflict"]);
        expect(after).toMatchObject({ status: "DRAFT", edit: 2, title: "Late" });
        expect(await usages(id)).toEqual([]);
      }
    }
  });

  it("waits for a question being withdrawn, and then refuses", async () => {
    const { a, list, id } = await simple();
    const preview = await read(a.cookie, id);
    const other = await connectAsApp();
    const observer = await connectAsApp();
    try {
      await other.query("BEGIN");
      await other.query(
        "UPDATE question_bank_items SET is_archived = true, archived_at = now() WHERE id = $1",
        [list[1].itemId],
      );
      await other.query("DELETE FROM question_search WHERE item_id = $1", [list[1].itemId]);
      const pending = confirm(a.cookie, preview).then((r) => r);
      const waiting = `SELECT pid FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query LIKE '%question_bank_items i JOIN paper_placements%'`;
      let pid: number | undefined;
      for (let i = 0; i < 200 && !pid; i++) {
        pid = (await observer.query<{ pid: number }>(waiting)).rows[0]?.pid;
        if (!pid) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await waitUntilBlocked(observer, pid ?? 0);
      await other.query("COMMIT");
      expect(code(await pending)).toBe("incomplete");
      await expectDraft(id);
    } finally {
      await other.end();
      await observer.end();
    }
  });

  it("leaves nothing behind when the last step fails, and can be tried again", async () => {
    const { a, id } = await simple();
    const preview = await read(a.cookie, id);
    const migrator = await connectAsMigrator();
    try {
      await migrator.query(
        "ALTER TABLE audit_logs ADD CONSTRAINT fixture_block_finalize CHECK (action <> 'paper.finalize') NOT VALID",
      );
      await confirm(a.cookie, preview).expect(500);
    } finally {
      await migrator.query(
        "ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS fixture_block_finalize",
      );
      await migrator.end();
    }
    await expectDraft(id);
    await confirm(a.cookie, preview).expect(200);
    expect(await usages(id)).toHaveLength(3);
  });

  it("archives and restores without touching the paper or its history", async () => {
    const { a, list, id } = await simple();
    for (const action of ["archive", "restore"])
      expect(code(await act(a.cookie, id, action).expect(409))).toBe("invalid_transition");
    await finalize(a.cookie, id);
    const final = await read(a.cookie, id);
    const history = await usages(id);
    const archived = body<Paper>(await act(a.cookie, id, "archive").expect(200));
    expect(archived).toMatchObject({ status: "ARCHIVED", edit: 1, archivedAt: expect.any(String) });
    // Asking again keeps the first date and adds no event.
    expect((await act(a.cookie, id, "archive").expect(200)).body).toEqual(archived);
    expect(await events(id, "paper.archive")).toBe(1);
    // Still there to be read, although its questions have since been withdrawn.
    await withdraw(list[0]);
    expect(await read(a.cookie, id)).toEqual({
      ...final,
      status: "ARCHIVED",
      archivedAt: archived.archivedAt,
    });
    expect(code(await api("put", `${base}/${id}`, a.cookie, resend(final)).expect(409))).toBe(
      "paper_finalized",
    );
    expect((await listed(a.cookie)).items).toEqual([]);
    expect((await listed(a.cookie, "?status=ARCHIVED")).items.map((p) => p.id)).toEqual([id]);
    expect(await usages(id)).toEqual(history);

    expect((await act(a.cookie, id, "restore").expect(200)).body).toMatchObject({
      status: "FINAL",
      archivedAt: null,
      finalizedAt: final.finalizedAt,
    });
    expect(await read(a.cookie, id)).toEqual(final);
    expect(await usages(id)).toEqual(history);
    expect(await events(id, "paper.restore")).toBe(1);
  });

  it("duplicates a paper of any status into an independent draft that uses nothing", async () => {
    const { at, a, id, list } = await simple();
    const group = await shared(at, many(2));
    const source = await read(a.cookie, id);
    await api(
      "put",
      `${base}/${id}`,
      a.cookie,
      resend(source, {
        sections: [
          section("Part A", pins(list, { marks: 500 }), { rules: [{ count: 3 }], answerCount: 2 }),
          section("Part B", pins(group)),
        ],
      }),
    ).expect(200);
    const copies: Copy[] = [];
    for (const step of [null, "finalize", "archive"]) {
      if (step === "finalize") await finalize(a.cookie, id);
      else if (step) await act(a.cookie, id, step).expect(200);
      const copy = body<Copy>(await act(a.cookie, id, "duplicate").expect(201));
      expect(copy).toEqual({
        id: expect.any(String),
        edit: 1,
        unavailable: 0,
        templateDropped: false,
        usedBefore: 0,
      });
      copies.push(copy);
      const original = await read(a.cookie, id);
      const made = await read(a.cookie, copy.id);
      expect(made).toMatchObject({
        status: "DRAFT",
        title: source.title + " (copy)",
        finalizedAt: null,
        archivedAt: null,
      });
      const content = (p: Paper & Record<string, unknown>) => ({
        ...resend(p, { title: "", expectedEdit: 0 }),
        shown: p.sections.map((s) => s.questions.map((q) => q.content)),
        method: p.method,
      });
      expect(content(made)).toEqual(content(original));
      expect(await usages(copy.id)).toEqual([]);
      expect(await events(copy.id, "paper.duplicate")).toBe(1);
    }
    expect(new Set([id, ...copies.map((c) => c.id)]).size).toBe(4);
    expect(await usages(id)).toHaveLength(5);

    // Changing a copy changes only that copy, and finalizing it records its own uses.
    const before = await read(a.cookie, id);
    const second = await read(a.cookie, copies[1].id);
    await api(
      "put",
      `${base}/${second.id}`,
      a.cookie,
      resend(second, { title: "Rewritten", sections: [section("Only", pins(list.slice(0, 1)))] }),
    ).expect(200);
    expect(await read(a.cookie, id)).toEqual(before);
    await finalize(a.cookie, second.id);
    expect((await usages(second.id)).map((u) => u.itemId)).toEqual([list[0].itemId]);
    // A copy of a copy is not "(copy) (copy)".
    const again = body<Copy>(await act(a.cookie, copies[0].id, "duplicate").expect(201));
    expect((await read(a.cookie, again.id)).title).toBe(source.title + " (copy)");
  });

  it("marks what a copy must replace, and drops a template no longer offered", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = await questions(at, many(3));
    const { v1, replace, start } = await template(at);
    const { id } = await create(a.cookie, start(list.slice(0, 2), { minutes: 60 }));
    await finalize(a.cookie, id);
    const kept = body<Copy>(await act(a.cookie, id, "duplicate").expect(201));
    expect(kept.templateDropped).toBe(false);
    expect(await read(a.cookie, kept.id)).toMatchObject({
      method: "EXPERT",
      template: { versionId: v1.id },
      changes: ["DURATION"],
    });
    await replace();
    await supersede(list[0]);
    const plain = body<Copy>(await act(a.cookie, id, "duplicate").expect(201));
    expect(plain).toMatchObject({ unavailable: 1, templateDropped: true });
    const made = await read(a.cookie, plain.id);
    expect(made).toMatchObject({ method: "MANUAL", template: null, changes: [] });
    expect(made.sections[0].questions.map((q) => q.content !== null)).toEqual([false, true]);
    // It cannot be finalized before the question is replaced; then it can.
    expect(code(await confirm(a.cookie, made).expect(409))).toBe("incomplete");
    await api(
      "put",
      `${base}/${plain.id}`,
      a.cookie,
      resend(made, { sections: [section("Part A", pins(list.slice(1)), { marks: 100 })] }),
    ).expect(200);
    await finalize(a.cookie, plain.id);

    await db.syllabusVersion.update({
      where: { id: at.versionId },
      data: { state: "RETIRED", retiredAt: new Date() },
    });
    expect(code(await act(a.cookie, id, "duplicate").expect(409))).toBe("syllabus_inactive");
  });

  it("makes one copy for one request, however often it is repeated, and another when asked", async () => {
    const { at, a, id } = await simple();
    const b = await institution([at.categoryId]);
    await finalize(a.cookie, id);
    const copies = () => db.examPaper.count({ where: { institutionId: a.id, NOT: { id } } });
    // Six requests at the same moment, and one more after the answer was lost.
    const key = randomUUID();
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => act(a.cookie, id, "duplicate", key).expect(201)),
    );
    const [first] = answers.map((r) => body<Copy>(r));
    for (const answer of answers) expect(answer.body).toEqual(first);
    expect(await copies()).toBe(1);
    expect(await events(first.id, "paper.duplicate")).toBe(1);
    // Also when the copy was edited in the meantime.
    const made = await read(a.cookie, first.id);
    await api("put", `${base}/${first.id}`, a.cookie, resend(made, { title: "Mine" })).expect(200);
    expect(body<Copy>(await act(a.cookie, id, "duplicate", key).expect(201))).toEqual({
      ...first,
      edit: 2,
    });
    expect(await copies()).toBe(1);

    // Asking again on purpose is a new request.
    const second = body<Copy>(await act(a.cookie, id, "duplicate").expect(201));
    expect(second.id).not.toBe(first.id);
    expect(await copies()).toBe(2);
    // A key belongs to one source, and is required.
    expect(code(await act(a.cookie, second.id, "duplicate", key).expect(409))).toBe(
      "request_reused",
    );
    await api("post", `${base}/${id}/duplicate`, a.cookie).expect(400);
    // What was discarded does not come back on its own.
    await api("post", `${base}/${second.id}/discard`, a.cookie, { expectedEdit: 1 }).expect(200);
    const { requestKey } = await db.paperCopy.findFirstOrThrow({ where: { copyId: second.id } });
    expect(code(await act(a.cookie, id, "duplicate", requestKey).expect(409))).toBe(
      "copy_discarded",
    );
    expect(await copies()).toBe(1);

    // The same key means nothing to another institution, and access is checked every time.
    await act(b.cookie, id, "duplicate", key).expect(404);
    await act(b.cookie, first.id, "duplicate", key).expect(404);
    const own = await create(b.cookie, draft(at, [section("A")]));
    const theirs = body<Copy>(await act(b.cookie, own.id, "duplicate", key).expect(201));
    expect(theirs.id).not.toBe(first.id);
    await revoke(a.id, at.categoryId);
    await act(a.cookie, id, "duplicate", key).expect(404);
    await cancel(b.id);
    expect(code(await act(b.cookie, own.id, "duplicate", key).expect(403))).toBe(
      "subscription_inactive",
    );
  });

  it("leaves no copy and no record behind when copying fails, so the same request can succeed", async () => {
    const { a, id } = await simple();
    const key = randomUUID();
    const admin = await connectAsMigrator();
    try {
      await admin.query(
        `ALTER TABLE audit_logs ADD CONSTRAINT fixture_block_copy CHECK (action <> 'paper.duplicate') NOT VALID`,
      );
      await act(a.cookie, id, "duplicate", key).expect(500);
      expect(await db.examPaper.count({ where: { institutionId: a.id } })).toBe(1);
      expect(await db.paperCopy.count({ where: { institutionId: a.id } })).toBe(0);
    } finally {
      await admin.query("ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS fixture_block_copy");
      await admin.end();
    }
    await act(a.cookie, id, "duplicate", key).expect(201);
    expect(await db.examPaper.count({ where: { institutionId: a.id } })).toBe(2);
  });

  it("calculates the maximum marks, refuses another number, and keeps older drafts usable", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = await questions(at, many(6));
    // Four of six optional questions at 4 marks, and a question with marks of its own.
    const sections = [
      section("A", pins(list.slice(0, 5)), { answerCount: 4 }),
      section("B", pins(list.slice(5), { marks: 250 })),
    ];
    const refused = await api("post", base, a.cookie, draft(at, sections, { maximum: 2000 }));
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      code: "maximum_mismatch",
      detail: expect.stringContaining("18.5"),
    });
    expect(await db.examPaper.count({ where: { institutionId: a.id } })).toBe(0);
    const { id } = await create(a.cookie, draft(at, sections, { maximum: 1850 }));
    expect(await read(a.cookie, id)).toMatchObject({ maximum: 1850, total: 1850 });

    // Saved before the maximum was calculated, with a number that never added up.
    await db.examPaper.update({ where: { id }, data: { maximum: 9900 } });
    const old = await read(a.cookie, id);
    expect(old).toMatchObject({ maximum: 1850, total: 1850 });
    const copy = body<Copy>(await act(a.cookie, id, "duplicate").expect(201));
    expect(await db.examPaper.findUniqueOrThrow({ where: { id: copy.id } })).toMatchObject({
      maximum: null,
      total: 1850,
    });
    await finalize(a.cookie, id);
    expect(await read(a.cookie, id)).toMatchObject({ status: "FINAL", maximum: 1850 });
    // Saving such a draft again clears the number.
    const saved = await create(a.cookie, draft(at, sections));
    await db.examPaper.update({ where: { id: saved.id }, data: { maximum: 9900 } });
    const again = resend(await read(a.cookie, saved.id));
    await api("put", `${base}/${saved.id}`, a.cookie, again).expect(200);
    expect((await db.examPaper.findUniqueOrThrow({ where: { id: saved.id } })).maximum).toBeNull();
  });

  it("finds papers by words, status, category and method, in the order asked for", async () => {
    const at = await place();
    const other = await place();
    const a = await institution([at.categoryId, other.categoryId]);
    const list = await questions(at, many(2));
    const titles = ["Beta 100% unit", "alpha unit test", "Gamma_1 mock"];
    const ids: string[] = [];
    for (const title of titles)
      ids.push((await create(a.cookie, draft(at, [section("A", pins(list))], { title }))).id);
    const elsewhere = await create(a.cookie, draft(other, [], { title: "Delta" }));
    await finalize(a.cookie, ids[0]);
    await finalize(a.cookie, ids[1]);
    await act(a.cookie, ids[1], "archive").expect(200);
    const found = async (query: string) =>
      (await listed(a.cookie, "?" + query)).items.map((p) => p.title);
    // Finalizing counts as the last change; archived papers are kept apart.
    expect(await found("")).toEqual([titles[0], "Delta", titles[2]]);
    expect(await found("sort=oldest")).toEqual([titles[2], "Delta", titles[0]]);
    expect(await found("sort=title")).toEqual([titles[0], "Delta", titles[2]]);
    expect(await found("status=DRAFT&sort=title")).toEqual(["Delta", titles[2]]);
    expect(await found("status=FINAL")).toEqual([titles[0]]);
    expect(await found("status=ARCHIVED")).toEqual([titles[1]]);
    expect(await found("q=" + encodeURIComponent("  UNIT beta "))).toEqual([titles[0]]);
    expect(await found("q=unit&status=ARCHIVED")).toEqual([titles[1]]);
    // Not patterns, but the characters themselves.
    expect(await found("q=" + encodeURIComponent("%"))).toEqual([titles[0]]);
    expect(await found("q=" + encodeURIComponent("a_"))).toEqual([titles[2]]);
    expect(await found("q=" + encodeURIComponent("\\"))).toEqual([]);
    expect(await found("categoryId=" + other.categoryId)).toEqual(["Delta"]);
    expect(await found("method=EXPERT")).toEqual([]);
    expect((await listed(a.cookie, "?offset=2")).total).toBe(3);
    expect(await found("offset=2")).toEqual([titles[2]]);
    for (const bad of ["status=GONE", "sort=size", "method=x", "categoryId=x", "offset=-1", "z=1"])
      await api("get", `${base}?${bad}`, a.cookie).expect(400);
    // Another institution finds none of it by asking for the category.
    const b = await institution([at.categoryId]);
    expect((await listed(b.cookie, "?categoryId=" + at.categoryId)).total).toBe(0);
    expect(elsewhere.id).toBeTruthy();
  });

  it("records a question once per paper and institution, across its revisions", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const b = await institution([at.categoryId]);
    const [q] = await questions(at, many(1));
    const use = async (who: Institution, revisionId: string) => {
      const { id } = await create(who.cookie, draft(at, [section("A", [{ revisionId }])]));
      await finalize(who.cookie, id);
      return id;
    };
    const first = await use(a, q.revisionId);
    await use(b, q.revisionId);
    const successor = await supersede(q);
    const second = await use(a, successor);
    const rows = await db.questionUsage.findMany({
      where: { institutionId: a.id, itemId: q.itemId },
      orderBy: { usedAt: "asc" },
      select: { paperId: true, revisionId: true },
    });
    expect(rows).toEqual([
      { paperId: first, revisionId: q.revisionId },
      { paperId: second, revisionId: successor },
    ]);
    expect(await db.questionUsage.count({ where: { institutionId: b.id } })).toBe(1);
  });

  it("follows the subscription and the licence at every step, and returns with them", async () => {
    const { at, a, id } = await simple();
    const other = await simple();
    const waiting = await create(
      a.cookie,
      resend(await read(a.cookie, id), { expectedEdit: 0, title: "Waiting" }),
    );
    const preview = await read(a.cookie, waiting.id);
    await finalize(a.cookie, id);
    const final = await read(a.cookie, id);
    const attempts = () => [
      api("get", base, a.cookie),
      api("get", `${base}/${id}`, a.cookie),
      confirm(a.cookie, preview),
      confirm(a.cookie, final),
      act(a.cookie, id, "archive"),
      act(a.cookie, id, "restore"),
      act(a.cookie, id, "duplicate"),
    ];

    await cancel(a.id);
    for (const attempt of attempts())
      expect(code(await attempt.expect(403))).toBe("subscription_inactive");
    // The same once a period has run out by itself.
    await db.institutionSubscription.create({
      data: {
        institutionId: a.id,
        startsAt: new Date(Date.now() - 86_400_000),
        endsAt: new Date(Date.now() - 2000),
        createdById: ownerId,
      },
    });
    for (const attempt of attempts())
      expect(code(await attempt.expect(403))).toBe("subscription_inactive");
    await db.institutionSubscription.create({
      data: {
        institutionId: a.id,
        startsAt: new Date(Date.now() - 1000),
        endsAt: new Date(Date.now() + 86_400_000),
        createdById: ownerId,
      },
    });
    expect(await read(a.cookie, id)).toEqual(final);

    await db.institutionCategoryGrant.create({
      data: { institutionId: a.id, categoryId: other.at.categoryId, grantedById: ownerId },
    });
    await revoke(a.id, at.categoryId);
    expect((await listed(a.cookie)).total).toBe(0);
    for (const attempt of attempts().slice(1)) await attempt.expect(404);
    await expectDraft(waiting.id);
    expect(await usages(id)).toHaveLength(3);
    await db.institutionCategoryGrant.create({
      data: { institutionId: a.id, categoryId: at.categoryId, grantedById: ownerId },
    });
    expect(await read(a.cookie, id)).toEqual(final);
    await confirm(a.cookie, preview).expect(200);
  });

  it("gives no one else a way in, not even by a paper's exact address", async () => {
    const { at, a, id } = await simple();
    const waiting = await create(
      a.cookie,
      resend(await read(a.cookie, id), { expectedEdit: 0, title: "Waiting" }),
    );
    const preview = await read(a.cookie, waiting.id);
    await finalize(a.cookie, id);
    const final = await read(a.cookie, id);
    const b = await institution([at.categoryId]);
    const reader = await staff(["paper.read", "paper.generate", "exam.archive"]);
    for (const [cookie, status] of [
      [b.cookie, 404],
      [owner, 403],
      [reader.cookie, 403],
      [undefined, 401],
    ] as const) {
      await api("get", `${base}/${id}`, cookie).expect(status);
      for (const action of ["archive", "restore", "duplicate"])
        await act(cookie, id, action).expect(status);
      for (const p of [preview, final])
        await api("post", `${base}/${p.id}/finalize`, cookie, {
          expectedEdit: p.edit,
          digest: p.digest,
        }).expect(status);
      await api("post", `${base}/${id}/discard`, cookie, { expectedEdit: 1 }).expect(status);
    }
    await api("get", `${base}/${randomUUID()}`, b.cookie).expect(404);
    expect(await read(a.cookie, id)).toEqual(final);
    await expectDraft(waiting.id);
    expect(await db.examPaper.count({ where: { institutionId: b.id } })).toBe(0);
  });

  it("finalizes the largest paper within its transaction", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = await questions(at, many(300));
    const { id } = await create(a.cookie, draft(at, [section("All", pins(list))]));
    const preview = await read(a.cookie, id);
    const started = performance.now();
    await confirm(a.cookie, preview).expect(200);
    console.info("300 questions finalized over HTTP", {
      ms: Math.round(performance.now() - started),
    });
    expect(await usages(id)).toHaveLength(300);
  });

  it("holds to the same rules in the database itself", async () => {
    const { a, id, list } = await simple();
    const { id: spare } = await create(
      a.cookie,
      resend(await read(a.cookie, id), { expectedEdit: 0, title: "Spare" }),
    );
    await finalize(a.cookie, id);
    const immutable = /finalized paper is immutable/;
    const finalizeRow = `UPDATE exam_papers SET status = 'FINAL', finalized_at = now(),
      finalized_by_id = '${ownerId}' WHERE id = $1`;
    const snapshot = `INSERT INTO paper_snapshots (paper_id, digest, content)
      VALUES ($1, '${"0".repeat(64)}', '{"v": 1}')`;
    const probe = (rest: [string, RegExp][], values: unknown[] = [id], asMigrator = false) =>
      inRollback(async (tx) => {
        for (const [sql, reason] of rest)
          await expectRefused(tx, sql, reason, sql.includes("$1") ? values : undefined);
      }, asMigrator);

    await probe([
      ...["title = 'x'", "edit = 9", "total = 1", "changes = '{}', minutes = 1"].map(
        (what): [string, RegExp] => [setPaper(what), immutable],
      ),
      [setPaper("status = 'DRAFT', finalized_at = NULL, finalized_by_id = NULL"), immutable],
      [setPaper("finalized_at = now()"), immutable],
      [setPaper("status = 'ARCHIVED', archived_at = now(), title = 'x'"), immutable],
      [setPaper("status = 'ARCHIVED'"), /exam_paper_status_check/],
      ["DELETE FROM exam_papers WHERE id = $1", /cannot be deleted/],
      ["UPDATE paper_sections SET marks = 1 WHERE paper_id = $1", immutable],
      ["DELETE FROM paper_sections WHERE paper_id = $1", immutable],
      ["UPDATE paper_placements SET marks = 1 WHERE paper_id = $1", immutable],
      ["DELETE FROM paper_placements WHERE paper_id = $1", immutable],
      [
        `INSERT INTO paper_sections (paper_id, position, title, instructions, marks, negative)
         VALUES ($1, 9, 'x', '', 1, 0)`,
        immutable,
      ],
      ["UPDATE paper_snapshots SET content = '{}' WHERE paper_id = $1", /permission denied/],
      ["DELETE FROM paper_snapshots WHERE paper_id = $1", /permission denied/],
      ["UPDATE question_usages SET used_at = now() WHERE paper_id = $1", /permission denied/],
      ["DELETE FROM question_usages WHERE paper_id = $1", /permission denied/],
      [snapshot, /paper_snapshots_pkey/],
      [usage(), /question_usages_pkey/],
    ]);
    const copyRecords = [
      `UPDATE paper_copies SET copy_id = source_id WHERE institution_id = '${a.id}'`,
      `DELETE FROM paper_copies WHERE institution_id = '${a.id}'`,
    ];
    await act(a.cookie, id, "duplicate").expect(201);
    await probe(copyRecords.map((sql) => [sql, /permission denied/]));
    await probe(
      copyRecords.map((sql) => [sql, /append-only/]),
      [],
      true,
    );
    // Not even the owner of the tables.
    await probe(
      [
        ["UPDATE paper_snapshots SET content = '{}' WHERE paper_id = $1", /append-only/],
        ["DELETE FROM question_usages WHERE paper_id = $1", /append-only/],
        ["TRUNCATE question_usages", /cannot be truncated/],
        ["TRUNCATE exam_papers CASCADE", /cannot be truncated/],
      ],
      [id],
      true,
    );
    // A draft has neither, cannot skip a step, and cannot be finalized by half.
    await probe(
      [
        [snapshot, /Only a finalized paper has a snapshot/],
        [usage(), /only for a question of a finalized paper/],
        [
          setPaper(
            `status = 'ARCHIVED', finalized_at = now(), archived_at = now(), finalized_by_id = '${ownerId}'`,
          ),
          immutable,
        ],
        [
          setPaper(
            `status = 'FINAL', finalized_at = now(), finalized_by_id = '${ownerId}', title = 'x'`,
          ),
          immutable,
        ],
        [
          `INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, presented, status, finalized_at, finalized_by_id, updated_at)
           SELECT gen_random_uuid(), institution_id, category_id, version_id, 'x', 1, 'FINAL', now(), '${ownerId}', now()
             FROM exam_papers WHERE id = $1`,
          /starts as a draft/,
        ],
      ],
      [spare],
    );
    const commit = "SET CONSTRAINTS ALL IMMEDIATE";
    const needs = /needs its snapshot and the use of every question/;
    await inRollback(async (tx) => {
      await expectAccepted(tx, finalizeRow, [spare]);
      await expectRefused(tx, commit, needs);
      await expectAccepted(tx, snapshot, [spare]);
      await expectRefused(tx, commit, needs);
      await expectAccepted(tx, usage(`AND q.item_id <> '${list[0].itemId}'`), [spare]);
      await expectRefused(tx, commit, needs);
      await expectRefused(
        tx,
        `INSERT INTO question_usages (paper_id, item_id, revision_id, institution_id, used_at)
         SELECT $1, r.item_id, r.id, p.institution_id, p.finalized_at
           FROM question_revisions r, exam_papers p WHERE p.id = $1
            AND NOT EXISTS (SELECT 1 FROM paper_placements q WHERE q.paper_id = $1 AND q.item_id = r.item_id) LIMIT 1`,
        /only for a question of a finalized paper/,
        [spare],
      );
      await expectAccepted(tx, usage(`AND q.item_id = '${list[0].itemId}'`), [spare]);
      await expectAccepted(tx, commit);
    });
    // Nor with a stored number of questions that is not the paper's.
    await inRollback(async (tx) => {
      await expectAccepted(tx, setPaper("presented = 2"), [spare]);
      await expectAccepted(tx, finalizeRow, [spare]);
      await expectAccepted(tx, snapshot, [spare]);
      await expectAccepted(tx, usage(), [spare]);
      await expectRefused(tx, commit, needs);
    });
    // A draft is still discarded whole.
    await inRollback(async (tx) => {
      await expectAccepted(tx, "DELETE FROM exam_papers WHERE id = $1", [spare]);
    });
    await expectDraft(spare);
  });
});
