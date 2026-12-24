// Photon Exam Phase 6C over HTTP and PostgreSQL: blueprints from draft to withdrawal,
// who may do what, what licensed institutions see, papers copied from a template, what
// counts as customized, drawing what a template still lacks, and the database's own
// rules. The patterns are illustrative: they are not those of any real examination.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../src/database/prisma.service.js";
import { InstitutionAccess } from "../src/institutions/institution-access.service.js";
import { expectAccepted, expectRefused, inRollback } from "./support/db.js";
import { body, examFixture, many, tag, type Json, type Place } from "./support/exam.js";

type Issue = { field: string; message: string };
type Open = {
  id: number;
  kind: string;
  name: string;
  section: number | null;
  rule: number | null;
};
type Version = {
  id: string;
  number: number;
  state: string;
  edit: number;
  blueprint: { id: string; name: string };
  edition: { versionId: string };
  presented: number;
  toAnswer: number;
  total: number;
  digest: string | null;
  subjects: string[];
  sections: { title: string; offeringId: string | null; rules: Json[] }[];
  labels: Record<string, string>;
  issues: Issue[];
  offered: boolean;
  unresolved: Open[];
  retireReason: string | null;
  source: string;
  description: string;
};
type Blueprint = {
  id: string;
  name: string;
  edit: number;
  isActive: boolean;
  versions: { id: string; number: number; state: string }[];
};
type Saved = { id: string; edit: number; total: number; issues: string[]; changes: string[] };
type Picked = { revisionId: string; itemId: string; generationId: string | null };
type Outcome = {
  id: string;
  state: string;
  sections: { section: number; questions: Picked[] }[];
  shortages: { reason: string; requested: number; available: number; inPaper: number }[];
};

const easy = (count: number) => ({ count, difficulty: { EASY: count, MEDIUM: 0, HARD: 0 } });
const mixed = { count: 3, difficulty: { EASY: 1, MEDIUM: 1, HARD: 1 } };
const section = (title: string, rules: Json[], more: Json = {}) => ({
  title,
  instructions: "",
  marks: 100,
  negative: 0,
  rules,
  ...more,
});
/** Two sections: four easy one-mark questions, and any two of three for three marks. */
const pattern = (more: Json = {}) => ({
  description: "A short unit test.",
  source: "Fixture pattern, checked by the test author",
  subjects: [],
  minutes: 45,
  instructions: "Answer as directed.",
  maximum: 1000,
  sections: [
    section("Part A", [easy(4)]),
    section("Part B", [mixed], { marks: 300, answerCount: 2, instructions: "Any two." }),
  ],
  ...more,
});
/** The draft as a form sends it back: nothing changed, every open choice kept. */
const unchanged = (v: Version, more: Json = {}) =>
  pattern({
    subjects: v.subjects,
    maximum: v.total,
    sections: v.sections,
    unresolved: v.unresolved.map(({ id, section: s, rule }) => ({ id, section: s, rule })),
    ...more,
  });
/** What an institution's editor sends for an untouched copy, with chosen questions. */
const copyOf = (
  at: Place,
  versionId: string,
  questions: Picked[][] = [[], []],
  more: Json = {},
) => {
  const { sections, subjects, minutes, instructions, maximum } = pattern();
  return {
    categoryId: at.categoryId,
    versionId: at.versionId,
    blueprintVersionId: versionId,
    title: "Unit test",
    subtitle: "",
    subjects,
    minutes,
    instructions,
    maximum,
    expectedEdit: 0,
    sections: sections.map((s, i) => ({
      ...s,
      questions: questions[i].map(({ revisionId, generationId }) => ({ revisionId, generationId })),
    })),
    ...more,
  };
};
const fill = (at: Place, more: Json = {}, kept: Picked[][] = [[], []]) => ({
  requestKey: randomUUID(),
  categoryId: at.categoryId,
  versionId: at.versionId,
  subjects: [],
  fill: true,
  sections: [
    { questions: kept[0].map((q) => q.revisionId), rules: [easy(4)] },
    { questions: kept[1].map((q) => q.revisionId), rules: [mixed] },
  ],
  ...more,
});
/** The questions of each of the two sections. */
const bySection = (o: Outcome) =>
  [0, 1].map((i) => o.sections.find((s) => s.section === i)?.questions ?? []);
const ascending = (a: number, b: number) => a - b;
// Statements for the database's own rules; $1 is the row.
const setVersion = (what: string) => `UPDATE blueprint_versions SET ${what} WHERE id = $1`;
const changePaper = (what: string) => `UPDATE exam_papers SET ${what} WHERE id = $1`;
const copyPaper = (id: string) => `
  INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, blueprint_version_id, changes, updated_at)
  SELECT gen_random_uuid(), institution_id, category_id, version_id, 'x', ${id}, ARRAY['MARKS'], now()
    FROM exam_papers WHERE id = $1`;
const AUTHOR = ["blueprint.manage"];
const CURATOR = ["paper.read", "expert.manage"];

describe("Photon Expert blueprints", () => {
  let db: PrismaService;
  let owner: string;
  let ownerId: string;
  const { current, api, institution, staff, cancel, revoke, place, questions, shared, made } =
    examFixture();
  const admin = "admin/blueprints";
  const templates = "institution/blueprints";

  const create = async (at: Place, name = "Unit test " + tag(), cookie = owner) =>
    body<Version>(
      await api("post", admin, cookie, {
        name,
        categoryId: at.categoryId,
        versionId: at.versionId,
      }).expect(201),
    );
  const save = async (v: Pick<Version, "id" | "edit">, content: Json = pattern()) =>
    body<Version>(
      await api("put", `${admin}/versions/${v.id}`, owner, {
        ...content,
        expectedEdit: v.edit,
      }).expect(200),
    );
  const publish = async (v: Pick<Version, "id" | "edit">) =>
    body<Version>(
      await api("post", `${admin}/versions/${v.id}/publish`, owner, {
        expectedEdit: v.edit,
      }).expect(200),
    );
  const published = async (at: Place, content?: Json) =>
    publish(await save(await create(at), content));
  const version = async (id: string) =>
    body<Version>(await api("get", `${admin}/versions/${id}`, owner).expect(200));
  const blueprint = async (id: string) =>
    body<Blueprint>(await api("get", `${admin}/${id}`, owner).expect(200));
  const listed = async (cookie: string, query = "") =>
    body<{ items: { versionId: string; name: string }[]; total: number }>(
      await api("get", templates + query, cookie).expect(200),
    );
  const bank = (at: Place) =>
    questions(at, [
      ...many(8, { difficulty: "EASY" }),
      ...many(4, { difficulty: "MEDIUM" }),
      ...many(4, { difficulty: "HARD" }),
    ]);
  const drawn = async (cookie: string, payload: Json) =>
    body<Outcome>(await api("post", "institution/papers/draws", cookie, payload).expect(200));

  /**
   * A published version of an old edition, and a newer one whose first subject has only
   * the chapters named. The second subject is left out unless asked for.
   */
  async function moved(chapters: string[], sections: (at: Place) => Json[], more: Json = {}) {
    const at = await place();
    const v1 = await published(at, pattern({ sections: sections(at), ...more }));
    const { syllabusId } = await db.syllabusVersion.findUniqueOrThrow({
      where: { id: at.versionId },
    });
    const { subjectId } = await db.offering.findUniqueOrThrow({
      where: { id: at.offerings[0].id },
    });
    const edition = await made(`syllabi/${syllabusId}/versions`, {});
    const offering = await made(`versions/${edition}/offerings`, { subjectId });
    const places: Record<string, { id: string; topicId: string }> = {};
    for (const name of chapters) {
      const id = await made(`offerings/${offering}/chapters`, { code: "n" + name, name });
      const topicId = await made(`chapters/${id}/topics`, { code: "n-1", name: "Topic" });
      places[name.toLowerCase()] = { id, topicId };
    }
    const { id, edit } = await blueprint(v1.blueprint.id);
    const start = (versionId: string) =>
      api("post", `${admin}/${id}/versions`, owner, {
        fromId: v1.id,
        versionId,
        expectedEdit: edit,
      });
    return { at, v1, edition, offering, places, start };
  }
  const activate = (edition: string) =>
    api("post", `admin/taxonomy/versions/${edition}/activate`, owner, { expectedEdit: 0 }).expect(
      200,
    );
  const copied = async (m: Awaited<ReturnType<typeof moved>>) => {
    await activate(m.edition);
    return body<Version>(await m.start(m.edition).expect(201));
  };
  const putDraft = (v: Version, content: Json) =>
    api("put", `${admin}/versions/${v.id}`, owner, { ...content, expectedEdit: v.edit });

  beforeAll(() => {
    ({ db, owner, ownerId } = current());
  });

  it("takes a blueprint from an empty draft to publication, successor and withdrawal", async () => {
    const at = await place();
    const name = "Unit test " + tag();
    const first = await create(at, "  " + name + " ");
    expect(first).toMatchObject({ number: 1, state: "DRAFT", presented: 0, offered: false });
    expect(first.blueprint.name).toBe(name);
    expect(first.issues.map((i) => i.field)).toEqual(["source", "minutes", "sections", "maximum"]);

    // A draft may be saved incomplete, but not published.
    const partial = await save(first, pattern({ maximum: 900, source: " " }));
    expect(partial).toMatchObject({ presented: 7, toAnswer: 6, total: 1000, edit: first.edit + 1 });
    const refused = await api("post", `${admin}/versions/${first.id}/publish`, owner, {
      expectedEdit: partial.edit,
    }).expect(409);
    expect(refused.body).toMatchObject({
      code: "incomplete",
      errors: [{ field: "source" }, { field: "maximum" }],
    });
    const ready = await save(partial);
    const v1 = await publish(ready);
    expect(v1).toMatchObject({ state: "PUBLISHED", offered: true, issues: [], total: 1000 });
    expect(v1.digest).toMatch(/^[0-9a-f]{64}$/);

    // Published content is fixed. Changing it means another version, copied from this one.
    for (const [method, path, payload] of [
      ["put", "", { ...pattern({ minutes: 60 }), expectedEdit: v1.edit }],
      ["post", "/discard", { expectedEdit: v1.edit }],
      ["post", "/publish", { expectedEdit: v1.edit }],
    ] as const)
      expect(
        (await api(method, `${admin}/versions/${v1.id}${path}`, owner, payload).expect(409)).body,
      ).toMatchObject({ code: "version_sealed" });
    const before = await blueprint(v1.blueprint.id);
    const next = body<Version>(
      await api("post", `${admin}/${before.id}/versions`, owner, {
        fromId: v1.id,
        expectedEdit: before.edit,
      }).expect(201),
    );
    expect(next).toMatchObject({
      number: 2,
      state: "DRAFT",
      total: 1000,
      unresolved: [],
      digest: null,
    });
    expect(next.sections).toEqual(v1.sections);
    // The same screen, not reloaded, is told; a reloaded one finds the open draft.
    await api("post", `${admin}/${before.id}/versions`, owner, {
      fromId: v1.id,
      expectedEdit: before.edit,
    })
      .expect(409)
      .expect(({ body: b }) => expect(b).toMatchObject({ code: "edit_conflict" }));
    await api("post", `${admin}/${before.id}/versions`, owner, {
      fromId: v1.id,
      expectedEdit: before.edit + 1,
    })
      .expect(409)
      .expect(({ body: b }) => expect(b).toMatchObject({ code: "open_draft" }));
    const v2 = await publish(await save(next, pattern({ minutes: 60 })));
    expect(await version(v1.id)).toMatchObject({
      state: "RETIRED",
      offered: false,
      retireReason: "Replaced by version 2.",
      digest: v1.digest,
      total: 1000,
    });

    await api("post", `${admin}/${before.id}/archive`, owner, {
      expectedEdit: (await blueprint(before.id)).edit,
    })
      .expect(409)
      .expect(({ body: b }) => expect(b).toMatchObject({ code: "invalid_transition" }));
    await api("post", `${admin}/versions/${v2.id}/withdraw`, owner, {
      expectedEdit: v2.edit,
      reason: " ",
    }).expect(400);
    const gone = body<Version>(
      await api("post", `${admin}/versions/${v2.id}/withdraw`, owner, {
        expectedEdit: v2.edit,
        reason: "The pattern changed.",
      }).expect(200),
    );
    expect(gone).toMatchObject({ state: "RETIRED", retireReason: "The pattern changed." });
    const archived = body<Blueprint>(
      await api("post", `${admin}/${before.id}/archive`, owner, {
        expectedEdit: (await blueprint(before.id)).edit,
      }).expect(200),
    );
    expect(archived.isActive).toBe(false);
    await api("post", `${admin}/${before.id}/versions`, owner, {
      fromId: v2.id,
      expectedEdit: archived.edit,
    }).expect(409);
    await api("post", `${admin}/${before.id}/restore`, owner, {
      expectedEdit: archived.edit,
    }).expect(200);

    // Every step is in the audit log, by whom, without the content.
    const { items } = body<{ items: { action: string; number: number | null; actor: Json }[] }>(
      await api("get", `${admin}/${before.id}/history`, owner).expect(200),
    );
    expect(items.map((e) => e.action.replace("blueprint.", "")).toReversed()).toEqual([
      "create",
      "edit",
      "edit",
      "publish",
      "start_version",
      "edit",
      "publish",
      "withdraw",
      "archive",
      "restore",
    ]);
    expect(items.every((e) => e.actor.id === ownerId)).toBe(true);
    const logged = await db.auditLog.findMany({ where: { targetId: before.id } });
    expect(JSON.stringify(logged)).not.toContain("Fixture pattern");
  });

  it("keeps names unique, removes an abandoned blueprint and finds blueprints by state", async () => {
    const at = await place();
    const other = await place();
    const name = "Pattern " + tag();
    const a = await create(at, name);
    await create(other, name);
    await api("post", admin, owner, { ...at, offerings: undefined, name: name.toUpperCase() })
      .expect(409)
      .expect(({ body: b }) => expect(b).toMatchObject({ code: "duplicate" }));
    const b = await published(at);
    await api("put", `${admin}/${b.blueprint.id}`, owner, { name, expectedEdit: 1 }).expect(409);
    const renamed = body<Blueprint>(
      await api("put", `${admin}/${b.blueprint.id}`, owner, {
        name: name + " two",
        expectedEdit: 1,
      }).expect(200),
    );
    expect(renamed).toMatchObject({ name: name + " two", edit: 2 });

    const find = async (query: string) =>
      body<{ items: Blueprint[]; total: number }>(
        await api("get", `${admin}?categoryId=${at.categoryId}${query}`, owner).expect(200),
      ).items.map((i) => i.name);
    expect((await find("")).toSorted()).toEqual([name, name + " two"]);
    expect(await find("&status=DRAFT")).toEqual([name]);
    expect(await find("&status=PUBLISHED")).toEqual([name + " two"]);
    expect(await find("&status=ARCHIVED")).toEqual([]);
    expect(await find("&q=TWO")).toEqual([name + " two"]);

    expect(
      (
        await api("post", `${admin}/versions/${a.id}/discard`, owner, {
          expectedEdit: a.edit,
        }).expect(200)
      ).body,
    ).toEqual({ id: a.blueprint.id, removed: true });
    await api("get", `${admin}/${a.blueprint.id}`, owner).expect(404);
    // The name is free again, and the removal is recorded.
    await create(at, name);
    expect(
      await db.auditLog.count({
        where: { targetId: a.blueprint.id, action: "blueprint.discard_draft" },
      }),
    ).toBe(1);
  });

  it("refuses content that is not of the edition, does not add up or is too large", async () => {
    const at = await place();
    const other = await place();
    const draft = await create(at);
    const refused = async (content: Json, message: RegExp) => {
      const { body: b } = await api("put", `${admin}/versions/${draft.id}`, owner, {
        ...pattern(content),
        expectedEdit: draft.edit,
      }).expect(400);
      expect(JSON.stringify(b)).toMatch(message);
    };
    const foreign = other.offerings[0];
    await refused({ subjects: [foreign.id] }, /syllabus edition/);
    await refused(
      { sections: [section("A", [easy(1)], { offeringId: foreign.id })] },
      /syllabus edition/,
    );
    await refused(
      { sections: [section("A", [{ count: 1, chapterIds: [foreign.chapters[0].id] }])] },
      /syllabus/,
    );
    await refused({ sections: [section("A", [{ ...mixed, count: 4 }])] }, /add up/);
    await refused(
      { sections: [section("A", [easy(200)]), section("B", [easy(101)])] },
      /301 questions/,
    );
    await refused({ sections: [{ ...section("A", []), questions: [] }] }, /questions/);
    // A rule that can never match is allowed in a draft and named before publication.
    const [biology, physics] = at.offerings;
    const saved = await save(
      draft,
      pattern({
        maximum: 100,
        sections: [
          section("A", [{ count: 1, chapterIds: [physics.chapters[0].id] }], {
            offeringId: biology.id,
          }),
        ],
      }),
    );
    expect(saved.issues).toEqual([
      {
        field: "sections.0.rules.0",
        message: "A, rule 1: the chapter “ch-1” belongs to another subject.",
      },
    ]);
    expect(saved.labels[physics.chapters[0].id]).toBe("ch-1");
  });

  it("separates authors, curators and readers, and asks for a recent sign-in to publish", async () => {
    const at = await place();
    const author = await staff(AUTHOR);
    const curator = await staff(CURATOR);
    const denied = await staff(CURATOR, ["blueprint.manage"]);
    const half = await staff(["expert.manage"]);
    const reader = await staff(["question.read", "paper.read"]);
    const learner = await institution([at.categoryId]);
    const draft = await create(at, undefined, author.cookie);
    const url = `${admin}/versions/${draft.id}`;
    const content = { ...pattern(), expectedEdit: draft.edit };

    // Authors can pick a category and edition without other permissions.
    await api("get", "taxonomy/categories", author.cookie).expect(200);
    await api("get", `${admin}/editions/${at.versionId}/outline`, author.cookie).expect(200);
    await api("get", `${admin}/facets?categoryId=${at.categoryId}`, author.cookie).expect(200);

    for (const { cookie } of [reader, learner]) {
      await api("get", admin, cookie).expect(403);
      await api("get", url, cookie).expect(403);
      await api("put", url, cookie, content).expect(403);
    }
    await api("get", admin).expect(401);
    for (const { cookie } of [curator, denied, half]) {
      await api("get", url, cookie).expect(200);
      await api("put", url, cookie, content).expect(403);
      await api("post", admin, cookie, {
        name: "No",
        categoryId: at.categoryId,
        versionId: at.versionId,
      }).expect(403);
    }
    const saved = body<Version>(await api("put", url, author.cookie, content).expect(200));
    const now = { expectedEdit: saved.edit };
    await api("post", url + "/publish", author.cookie, now).expect(403);
    await api("post", url + "/publish", half.cookie, now).expect(403);
    // Bank numbers need question.read as well.
    await api("post", url + "/availability", author.cookie).expect(403);
    const checker = await staff([...AUTHOR, "question.read"]);
    await api("post", url + "/availability", checker.cookie).expect(200);

    await db.userSession.updateMany({
      where: { userId: curator.id },
      data: { authenticatedAt: new Date(Date.now() - 3600_000) },
    });
    await api("post", url + "/publish", curator.cookie, now).expect(401);
    await db.userSession.updateMany({
      where: { userId: curator.id },
      data: { authenticatedAt: new Date() },
    });
    const live = body<Version>(
      await api("post", url + "/publish", curator.cookie, now).expect(200),
    );
    await api("post", url + "/withdraw", author.cookie, {
      expectedEdit: live.edit,
      reason: "No",
    }).expect(403);
    // The curator who published is recorded on the version, not only the author.
    expect(
      await db.blueprintVersion.findUnique({
        where: { id: draft.id },
        select: { createdById: true, editedById: true, publishedById: true },
      }),
    ).toEqual({ createdById: author.id, editedById: author.id, publishedById: curator.id });
  });

  it("lets one of two simultaneous editors win, and never publishes half an edit", async () => {
    const at = await place();
    const draft = await save(await create(at));
    const put = (minutes: number) =>
      api("put", `${admin}/versions/${draft.id}`, owner, {
        ...pattern({ minutes }),
        expectedEdit: draft.edit,
      });
    const answers = await Promise.all([put(50), put(55), put(60)]);
    expect(answers.map((r) => r.status).toSorted(ascending)).toEqual([200, 409, 409]);
    expect(answers.find((r) => r.status === 409)?.body).toMatchObject({ code: "edit_conflict" });

    // Publishing what was reviewed: an edit that lands first stops it, and the reverse.
    const edit = draft.edit + 1;
    const [edited, publishedNow] = await Promise.all([
      api("put", `${admin}/versions/${draft.id}`, owner, {
        ...pattern({ minutes: 70 }),
        expectedEdit: edit,
      }),
      api("post", `${admin}/versions/${draft.id}/publish`, owner, { expectedEdit: edit }),
    ]);
    expect([edited.status, publishedNow.status].toSorted(ascending)).toEqual([200, 409]);
    const after = await version(draft.id);
    expect(after.state).toBe(publishedNow.status === 200 ? "PUBLISHED" : "DRAFT");

    // Two new versions at once: one draft.
    const live = after.state === "PUBLISHED" ? after : await publish(after);
    const { id, edit: at0 } = await blueprint(live.blueprint.id);
    const starts = await Promise.all(
      [1, 2].map(() =>
        api("post", `${admin}/${id}/versions`, owner, { fromId: live.id, expectedEdit: at0 }),
      ),
    );
    expect(starts.map((r) => r.status).toSorted(ascending)).toEqual([201, 409]);
  });

  describe("copied to another syllabus edition", () => {
    it("maps everything that exists there, and needs no decision", async () => {
      const m = await moved(
        ["CH-1", "ch-2"],
        ({ offerings: [{ id, chapters }] }) => [
          section(
            "A",
            [
              {
                count: 2,
                chapterIds: chapters.map((c) => c.id),
                topicIds: [chapters[0].topicId],
              },
            ],
            { offeringId: id },
          ),
          // Unrestricted on purpose, and still so afterwards.
          section("B", [{ count: 3 }]),
        ],
        { maximum: 500 },
      );
      // Not a draft edition, nor one of another category.
      await m.start(m.edition).expect(409);
      await m.start((await place()).versionId).expect(400);
      const next = await copied(m);
      expect(next).toMatchObject({ unresolved: [], issues: [], subjects: [] });
      expect(next.edition.versionId).toBe(m.edition);
      expect(next.sections[0]).toMatchObject({
        offeringId: m.offering,
        rules: [
          {
            count: 2,
            chapterIds: [m.places["ch-1"].id, m.places["ch-2"].id].toSorted(),
            topicIds: [m.places["ch-1"].topicId],
          },
        ],
      });
      expect(next.sections[1].rules).toMatchObject([
        { count: 3, offeringId: null, chapterIds: [], topicIds: [] },
      ]);
      // Activating the new edition retired the old one, so its template is no longer offered.
      const a = await institution([m.at.categoryId]);
      expect(await version(m.v1.id)).toMatchObject({ state: "PUBLISHED", offered: false });
      expect((await listed(a.cookie)).items).toEqual([]);
      await publish(next);
      expect((await listed(a.cookie)).items).toMatchObject([{ versionId: next.id }]);
    });

    it("keeps a partly missing choice open until the author decides", async () => {
      const m = await moved(
        ["ch-1"],
        ({ offerings: [{ id, chapters }] }) => [
          section("A", [
            {
              count: 2,
              offeringId: id,
              chapterIds: chapters.map((c) => c.id),
              topicIds: chapters.map((c) => c.topicId),
            },
          ]),
          section("B", [{ count: 1 }]),
        ],
        { maximum: 300 },
      );
      const before = await version(m.v1.id);
      const next = await copied(m);
      const open = [
        { id: 1, kind: "CHAPTER", name: "ch-2", section: 0, rule: 0 },
        { id: 2, kind: "TOPIC", name: "Topic", section: 0, rule: 0 },
      ];
      expect(next.unresolved).toEqual(open);
      expect(next.sections[0].rules).toMatchObject([
        { chapterIds: [m.places["ch-1"].id], topicIds: [m.places["ch-1"].topicId] },
      ]);
      expect(next.issues).toHaveLength(2);
      expect(next.issues[0]).toEqual({
        field: "sections.0.rules.0",
        message: expect.stringContaining("A, rule 1: the chapter “ch-2” is not in this syllabus"),
      });
      // Reopened, it says the same. The original version is untouched.
      expect(await version(next.id)).toMatchObject({ unresolved: open, issues: next.issues });
      expect(await version(m.v1.id)).toMatchObject({
        digest: before.digest,
        sections: before.sections,
        unresolved: [],
      });
      const refused = await api("post", `${admin}/versions/${next.id}/publish`, owner, {
        expectedEdit: next.edit,
      }).expect(409);
      expect(refused.body).toMatchObject({ code: "incomplete" });
      await api("post", `${admin}/versions/${next.id}/availability`, owner).expect(409);

      // Section A moves behind B, one choice is decided, and the other goes along.
      const [a, b] = next.sections;
      const half = body<Version>(
        await putDraft(
          next,
          unchanged(next, {
            sections: [b, a],
            unresolved: [{ id: 2, section: 1, rule: 0 }],
            resolved: [1],
          }),
        ).expect(200),
      );
      expect(half.unresolved).toEqual([{ ...open[1], section: 1 }]);
      await api("post", `${admin}/versions/${next.id}/publish`, owner, {
        expectedEdit: half.edit,
      }).expect(409);
      const done = body<Version>(
        await putDraft(half, unchanged(half, { unresolved: [], resolved: [2] })).expect(200),
      );
      expect(done).toMatchObject({ unresolved: [], issues: [] });
      expect((await publish(done)).state).toBe("PUBLISHED");
      const { metadata } = await db.auditLog.findFirstOrThrow({
        where: { targetId: next.blueprint.id, action: "blueprint.edit" },
        orderBy: { createdAt: "desc" },
      });
      expect(metadata).toMatchObject({ resolved: 1, unresolved: 0 });
    });

    it("never turns an entirely missing choice into an unrestricted rule by itself", async () => {
      const m = await moved(
        ["Another"],
        ({ offerings: [first, second] }) => [
          section("A", [{ count: 2, chapterIds: first.chapters.map((c) => c.id) }], {
            offeringId: first.id,
          }),
          section("B", [{ count: 1, chapterIds: [second.chapters[0].id] }], {
            offeringId: second.id,
          }),
          section("C", [{ count: 1, offeringId: second.id }]),
        ],
        { maximum: 400, subjects: [] },
      );
      const next = await copied(m);
      expect(next.unresolved.map(({ id: _id, ...u }) => u)).toEqual([
        { kind: "CHAPTER", name: "ch-1", section: 0, rule: 0 },
        { kind: "CHAPTER", name: "ch-2", section: 0, rule: 0 },
        { kind: "SUBJECT", name: expect.stringContaining("Physics"), section: 1, rule: null },
        { kind: "CHAPTER", name: "ch-1", section: 1, rule: 0 },
        { kind: "SUBJECT", name: expect.stringContaining("Physics"), section: 2, rule: 0 },
      ]);

      // A client that does not mention them, forgets one, claims both, or invents one.
      const kept = next.unresolved.map(({ id, section: s, rule }) => ({ id, section: s, rule }));
      for (const more of [
        { unresolved: undefined },
        { unresolved: kept.slice(1) },
        { resolved: [1] },
        { unresolved: kept.slice(1), resolved: [99] },
        { unresolved: [...kept.slice(1), kept[1]] },
      ]) {
        const { body: answer } = await putDraft(next, unchanged(next, more)).expect(409);
        expect(answer).toMatchObject({ code: "unresolved" });
      }
      // Nor can one be moved to a place that does not exist or is of another kind.
      for (const at of [
        { section: 9, rule: 0 },
        { section: 0, rule: 5 },
        { section: null, rule: null },
      ])
        await putDraft(
          next,
          unchanged(next, { unresolved: [{ id: 1, ...at }, ...kept.slice(1)] }),
        ).expect(400);
      expect(await version(next.id)).toMatchObject({
        edit: next.edit,
        unresolved: next.unresolved,
      });

      // The database refuses to publish it as well, whatever the service does.
      await inRollback(async (client) => {
        await expectRefused(
          client,
          setVersion(
            `state='PUBLISHED', published_at=now(), published_by_id=created_by_id, digest=repeat('a',64)`,
          ),
          /blueprint_version_state_check/,
          [next.id],
        );
      });

      // The author allows A any chapter, and removes B and C.
      const done = body<Version>(
        await putDraft(
          next,
          unchanged(next, {
            maximum: 200,
            sections: next.sections.slice(0, 1),
            unresolved: [],
            resolved: next.unresolved.map((u) => u.id),
          }),
        ).expect(200),
      );
      expect(done.sections[0].rules).toMatchObject([{ count: 2, chapterIds: [] }]);
      await publish(done);
    });

    it("keeps the blueprint's own missing subjects open", async () => {
      const m = await moved(["ch-1"], () => [section("A", [{ count: 2 }])], { maximum: 200 });
      // The same pattern, limited to a subject the new edition does not teach.
      const draft = body<Version>(await m.start(m.at.versionId).expect(201));
      const limited = await publish(
        body<Version>(
          await putDraft(draft, unchanged(draft, { subjects: [m.at.offerings[1].id] })).expect(200),
        ),
      );
      await activate(m.edition);
      const { edit } = await blueprint(limited.blueprint.id);
      const next = body<Version>(
        await api("post", `${admin}/${limited.blueprint.id}/versions`, owner, {
          fromId: limited.id,
          versionId: m.edition,
          expectedEdit: edit,
        }).expect(201),
      );
      expect(next.subjects).toEqual([]);
      expect(next.unresolved).toMatchObject([{ kind: "SUBJECT", section: null, rule: null }]);
      expect(next.issues).toMatchObject([{ field: "subjects" }]);
      await api("post", `${admin}/versions/${next.id}/publish`, owner, {
        expectedEdit: next.edit,
      }).expect(409);
    });
  });

  it("shows institutions only published templates of their licensed categories", async () => {
    const at = await place();
    const other = await place();
    const [mine, theirs] = [await published(at), await published(other)];
    const draft = await save(await create(at));
    const a = await institution([at.categoryId]);

    const page = await listed(a.cookie);
    expect(page).toMatchObject({ total: 1, items: [{ versionId: mine.id }] });
    expect((await listed(a.cookie, `?q=${mine.blueprint.name.slice(-8)}`)).total).toBe(1);
    expect((await listed(a.cookie, "?q=nothing-like-it")).total).toBe(0);
    await api("get", `${templates}?categoryId=${other.categoryId}`, a.cookie).expect(404);
    const detail = await api("get", `${templates}/${mine.id}`, a.cookie).expect(200);
    expect(detail.body).toMatchObject({
      number: 1,
      minutes: 45,
      presented: 7,
      toAnswer: 6,
      total: 1000,
      maximum: 1000,
      sections: [{ title: "Part A" }, { title: "Part B", answerCount: 2 }],
    });
    // Who wrote it and where it comes from stay with Photon staff.
    for (const response of [JSON.stringify(page), JSON.stringify(detail.body)]) {
      expect(response).not.toContain("Fixture pattern");
      expect(response).not.toMatch(/createdBy|publishedBy|digest|"source"/);
    }
    for (const id of [theirs.id, draft.id, randomUUID()]) {
      for (const call of [
        api("get", `${templates}/${id}`, a.cookie),
        api("post", `${templates}/${id}/availability`, a.cookie),
      ])
        expect((await call.expect(404)).body).toMatchObject({ code: "template_unavailable" });
    }
    // Institutions have no way to create or change one, whatever they send.
    await api("post", templates, a.cookie, { name: "Mine" }).expect(404);
    await api("put", `${templates}/${mine.id}`, a.cookie, pattern()).expect(404);
    await api("post", admin, a.cookie, { name: "Mine", ...at, offerings: undefined }).expect(403);
    await api("get", templates, owner).expect(403);

    await revoke(a.id, at.categoryId);
    expect((await listed(a.cookie)).items).toEqual([]);
    await api("get", `${templates}/${mine.id}`, a.cookie).expect(404);
    const b = await institution([at.categoryId]);
    await cancel(b.id);
    for (const call of [
      api("get", templates, b.cookie),
      api("get", `${templates}/${mine.id}`, b.cookie),
      api("post", `${templates}/${mine.id}/availability`, b.cookie),
      api("post", "institution/papers", b.cookie, copyOf(at, mine.id)),
    ])
      expect((await call.expect(403)).body).toMatchObject({ code: "subscription_inactive" });
  });

  it("copies a template into an independent paper, and tells whether it was customized", async () => {
    const at = await place();
    await bank(at);
    const template = await published(at);
    const a = await institution([at.categoryId]);
    const check = await api("post", `${templates}/${template.id}/availability`, a.cookie);
    expect(check.body).toEqual({ state: "SELECTED", shortages: [] });
    const chosen = bySection(await drawn(a.cookie, fill(at)));
    expect(chosen.map((s) => s.length)).toEqual([4, 3]);

    const post = async (payload: Json) =>
      body<Saved>(await api("post", "institution/papers", a.cookie, payload).expect(201));
    const paper = await post(copyOf(at, template.id, chosen));
    // Four at one mark and any two of three at three marks.
    expect(paper).toMatchObject({ total: 1000, issues: [], changes: [] });
    const detail = await api("get", "institution/papers/" + paper.id, a.cookie).expect(200);
    expect(detail.body).toMatchObject({
      method: "EXPERT",
      changes: [],
      template: { versionId: template.id, name: template.blueprint.name, number: 1, offered: true },
    });

    // Unfinished is not customized: the missing questions are named instead.
    const unfinished = await post(copyOf(at, template.id, [chosen[0].slice(1), []]));
    expect(unfinished.changes).toEqual([]);
    expect(unfinished.issues).toEqual([
      "Part A has 3 of 4 questions.",
      "Part B has 0 of 3 questions.",
      "Maximum marks differ from the section total.",
    ]);

    let edit = paper.edit;
    const put = async (more: Json, picks = chosen) => {
      const { blueprintVersionId: _omitted, ...copy } = copyOf(at, template.id, picks, more);
      const saved = body<Saved>(
        await api("put", "institution/papers/" + paper.id, a.cookie, {
          ...copy,
          expectedEdit: edit,
        }).expect(200),
      );
      edit = saved.edit;
      return saved.changes;
    };
    const [partA, partB] = pattern().sections;
    const asSent = (s: Json, i: number, more: Json = {}) => ({
      ...s,
      questions: chosen[i].map(({ revisionId, generationId }) => ({ revisionId, generationId })),
      ...more,
    });
    expect(await put({ minutes: 60 })).toEqual(["DURATION"]);
    expect(await put({ instructions: "Changed" })).toEqual(["INSTRUCTIONS"]);
    expect(
      await put({ sections: [asSent(partA, 0, { marks: 200 }), asSent(partB, 1)], maximum: 1400 }),
    ).toEqual(["MARKS"]);
    expect(
      await put({ sections: [asSent(partA, 0), asSent(partB, 1, { answerCount: 1 })] }),
    ).toEqual(["OPTIONAL"]);
    expect(
      await put({ sections: [asSent(partA, 0, { rules: [{ count: 4 }] }), asSent(partB, 1)] }),
    ).toEqual(["DIFFICULTY"]);
    expect(await put({ sections: [asSent(partA, 0)] })).toEqual(["SECTIONS"]);
    // A hard question where the template asks for easy ones, though the number is right.
    const [hard] = await questions(at, [{ difficulty: "HARD" }]);
    const swapped = [[{ ...hard, generationId: null }, ...chosen[0].slice(1)], chosen[1]];
    expect(await put({}, swapped)).toEqual(["QUESTIONS"]);
    // Put back as it was, it is no longer customized. The client's own claim is refused.
    expect(await put({})).toEqual([]);
    await api("put", "institution/papers/" + paper.id, a.cookie, {
      ...copyOf(at, template.id, chosen),
      changes: [],
      expectedEdit: edit,
    }).expect(400);

    const row = body<{ items: Json[] }>(
      await api("get", "institution/papers", a.cookie).expect(200),
    ).items.find((p) => p.id === paper.id);
    expect(row).toMatchObject({ method: "EXPERT", changes: [], template: { number: 1 } });
    // Nothing above touched the template.
    expect(await version(template.id)).toEqual({ ...template });
  });

  it("keeps a paper's template for life, also after it is replaced or withdrawn", async () => {
    const at = await place();
    const v1 = await published(at);
    const a = await institution([at.categoryId]);
    const post = (payload: Json) => api("post", "institution/papers", a.cookie, payload);
    const paper = body<Saved>(await post(copyOf(at, v1.id)).expect(201));
    const plain = body<Saved>(
      await post(copyOf(at, v1.id, undefined, { blueprintVersionId: null })),
    );

    const { id, edit } = await blueprint(v1.blueprint.id);
    const draft = body<Version>(
      await api("post", `${admin}/${id}/versions`, owner, {
        fromId: v1.id,
        expectedEdit: edit,
      }).expect(201),
    );
    const v2 = await publish(await save(draft, pattern({ minutes: 90 })));

    // The editor that loaded version 1 is told, instead of silently getting version 2.
    expect((await post(copyOf(at, v1.id)).expect(409)).body).toMatchObject({
      code: "template_withdrawn",
    });
    // The paper still compares with the version it came from.
    const put = (paperId: string, more: Json) =>
      api("put", "institution/papers/" + paperId, a.cookie, {
        ...copyOf(at, v1.id),
        ...more,
      });
    expect((await put(paper.id, { expectedEdit: 1 }).expect(200)).body).toMatchObject({
      changes: [],
    });
    const detail = await api("get", "institution/papers/" + paper.id, a.cookie).expect(200);
    expect(detail.body).toMatchObject({ template: { number: 1, offered: false } });
    // It can neither move to another template nor join one later.
    await put(paper.id, { expectedEdit: 2, blueprintVersionId: v2.id }).expect(400);
    await put(plain.id, { expectedEdit: 1 }).expect(400);
    expect(
      (await put(plain.id, { expectedEdit: 1, blueprintVersionId: null }).expect(200)).body,
    ).toMatchObject({ changes: [] });

    // A template of another category or edition is refused, licensed or not.
    const other = await place();
    const foreign = await published(other);
    await post(copyOf(at, foreign.id)).expect(400);
    await post(copyOf(other, foreign.id)).expect(404);
    // Drafts, and another institution's papers, are out of reach.
    const open = await save(await create(at));
    await post(copyOf(at, open.id)).expect(409);
    const b = await institution([at.categoryId]);
    await api("get", "institution/papers/" + paper.id, b.cookie).expect(404);

    // Losing the category or the subscription closes the paper like any other.
    await revoke(a.id, at.categoryId);
    await put(paper.id, { expectedEdit: 2 }).expect(404);
    await cancel(a.id);
    await put(paper.id, { expectedEdit: 2 }).expect(403);
  });

  it("counts questions picked by hand towards the template, and draws only the rest", async () => {
    const at = await place();
    const pool = await bank(at);
    const a = await institution([at.categoryId]);
    const byHand = (i: number): Picked => ({ ...pool[i], generationId: null });
    // Two easy ones in Part A; a hard one in Part B, where one is asked for.
    const kept = [[byHand(0), byHand(1)], [byHand(12)]];
    const outcome = await drawn(a.cookie, fill(at, {}, kept));
    const added = bySection(outcome);
    expect(added.map((s) => s.length)).toEqual([2, 2]);
    const all = [...kept.flat(), ...added.flat()].map((q) => q.itemId);
    expect(new Set(all).size).toBe(7);
    const counts = body<{ items: { placed: number }[] }>(
      await api(
        "post",
        "institution/papers/draws/availability",
        a.cookie,
        fill(at, { requestKey: undefined }, kept),
      ).expect(200),
    );
    expect(counts.items.map((r) => r.placed)).toEqual([2, 1]);

    // A question that no place accepts stays, and counts for nothing.
    const wrong = [[byHand(12)], []];
    expect(bySection(await drawn(a.cookie, fill(at, {}, wrong))).map((s) => s.length)).toEqual([
      4, 3,
    ]);
    // Without fill, the rules' numbers are added to what is there, as before.
    expect(
      bySection(await drawn(a.cookie, fill(at, { fill: undefined }, kept))).map((s) => s.length),
    ).toEqual([4, 3]);
    // Nothing left to draw.
    const complete = [
      [...kept[0], ...added[0]],
      [...kept[1], ...added[1]],
    ];
    await api("post", "institution/papers/draws", a.cookie, fill(at, {}, complete)).expect(400);
    const template = await published(at);
    expect(
      (
        await api("post", "institution/papers", a.cookie, copyOf(at, template.id, complete)).expect(
          201,
        )
      ).body,
    ).toMatchObject({ changes: [], issues: [], total: 1000 });
  });

  it("reports a shortage over all sections, chooses nothing and relaxes nothing", async () => {
    const at = await place();
    // Enough easy questions for either section, not for both; a passage that must stay whole.
    await questions(at, [
      ...many(4, { difficulty: "EASY" }),
      { difficulty: "MEDIUM" },
      { difficulty: "HARD" },
    ]);
    const template = await published(at);
    const a = await institution([at.categoryId]);
    const { body: supply } = await api(
      "post",
      `${templates}/${template.id}/availability`,
      a.cookie,
    ).expect(200);
    expect(supply).toMatchObject({
      state: "INFEASIBLE",
      shortages: [
        {
          reason: "SHARED",
          requested: 5,
          available: 4,
          inPaper: 0,
          places: [
            { section: 0, rule: 0, difficulty: "EASY", count: 4 },
            { section: 1, rule: 0, difficulty: "EASY", count: 1 },
          ],
        },
      ],
    });
    expect(
      (await api("post", `${admin}/versions/${template.id}/availability`, owner).expect(200)).body,
    ).toEqual(supply);
    const short = await drawn(a.cookie, fill(at));
    expect(short).toMatchObject({
      state: "INFEASIBLE",
      sections: [],
      shortages: [{ requested: 5 }],
    });
    // Neither check left anything behind but the one recorded draw.
    expect(await db.paperGeneration.count({ where: { institutionId: a.id } })).toBe(1);

    await shared(at, many(2, { difficulty: "EASY" }));
    const outcome = await drawn(a.cookie, fill(at));
    const chosen = bySection(outcome);
    expect(chosen.map((s) => s.length)).toEqual([4, 3]);
    // Both questions of the passage came along, side by side in Part A.
    expect(
      (
        await api("post", "institution/papers", a.cookie, copyOf(at, template.id, chosen)).expect(
          201,
        )
      ).body,
    ).toMatchObject({ changes: [], issues: [] });
  });

  it("does not save a copy when the template is withdrawn at the same moment", async () => {
    const at = await place();
    const template = await published(at);
    const a = await institution([at.categoryId]);
    const access = current().app.get(InstitutionAccess);
    const write = access.write.bind(access);
    vi.spyOn(access, "write").mockImplementationOnce(async (req, work) => {
      await api("post", `${admin}/versions/${template.id}/withdraw`, owner, {
        expectedEdit: template.edit,
        reason: "Withdrawn while the editor was open",
      }).expect(200);
      return write(req, work);
    });
    expect(
      (await api("post", "institution/papers", a.cookie, copyOf(at, template.id)).expect(409)).body,
    ).toMatchObject({ code: "template_withdrawn" });
    expect(await db.examPaper.count({ where: { institutionId: a.id } })).toBe(0);

    // At once, one or the other: a paper exists only if it was saved before the withdrawal.
    let papers = 0;
    for (let round = 0; round < 12; round++) {
      const next = await published(at);
      const copying = api("post", "institution/papers", a.cookie, copyOf(at, next.id));
      const withdrawing = api("post", `${admin}/versions/${next.id}/withdraw`, owner, {
        expectedEdit: next.edit,
        reason: "Race",
      });
      const results = await Promise.all(
        round % 2 ? [copying, withdrawing] : [withdrawing, copying],
      );
      const [saved, withdrawn] = round % 2 ? results : results.toReversed();
      expect(withdrawn.status).toBe(200);
      expect([201, 409]).toContain(saved.status);
      if (saved.status === 201) papers++;
    }
    expect(await db.examPaper.count({ where: { institutionId: a.id } })).toBe(papers);
  });

  it("leaves Manual and Random papers as they were", async () => {
    const at = await place();
    const pool = await bank(at);
    const a = await institution([at.categoryId]);
    const post = async (payload: Json) =>
      body<Saved>(await api("post", "institution/papers", a.cookie, payload).expect(201));
    const manual = await post({
      ...copyOf(at, "", [[{ ...pool[0], generationId: null }], []]),
      blueprintVersionId: undefined,
      sections: [{ ...section("A", []), questions: [{ revisionId: pool[0].revisionId }] }],
      maximum: null,
    });
    // More questions than its rules ask for is nobody's business without a template.
    expect(manual).toMatchObject({ changes: [], issues: [] });
    const [chosen] = bySection(await drawn(a.cookie, fill(at, { fill: undefined })));
    const random = await post({
      ...copyOf(at, ""),
      blueprintVersionId: undefined,
      maximum: null,
      sections: [
        {
          ...section("A", [easy(9)]),
          questions: chosen.map(({ revisionId, generationId }) => ({ revisionId, generationId })),
        },
      ],
    });
    expect(random).toMatchObject({ changes: [], issues: [] });
    const { items } = body<{ items: Json[] }>(
      await api("get", "institution/papers", a.cookie).expect(200),
    );
    expect(items.map((p) => [p.method, p.template, p.changes])).toEqual([
      ["RANDOM", null, []],
      ["MANUAL", null, []],
    ]);
  });

  it("refuses in the database what the service would never do", async () => {
    const at = await place();
    const live = await published(at);
    const draft = await save(await create(at));
    const a = await institution([at.categoryId]);
    const paper = body<Saved>(
      await api("post", "institution/papers", a.cookie, copyOf(at, live.id)).expect(201),
    );
    for (const asMigrator of [false, true])
      await inRollback(async (tx) => {
        const no = (sql: string, reason: RegExp, id = live.id) =>
          expectRefused(tx, sql, reason, [id]);
        await no(setVersion("minutes = 10"), /published blueprint version is immutable/);
        await no(setVersion("source = 'x'"), /immutable/);
        await no(
          setVersion(`state = 'RETIRED', retired_at = now(), retired_by_id = published_by_id,
               retire_reason = 'x', minutes = 10`),
          /immutable/,
        );
        await no(setVersion("state = 'DRAFT', published_at = NULL"), /immutable/);
        await no("DELETE FROM blueprint_versions WHERE id = $1", /cannot be deleted/);
        for (const sql of [
          "UPDATE blueprint_sections SET marks = 1 WHERE blueprint_version_id = $1",
          "DELETE FROM blueprint_sections WHERE blueprint_version_id = $1",
          `INSERT INTO blueprint_sections (blueprint_version_id, position, title, instructions, marks, negative, rules)
           VALUES ($1, 9, 'x', '', 1, 0, '[]')`,
        ])
          await no(sql, /Sections of a published blueprint version are immutable/);
        // A draft cannot be passed off as published, retired early or given away.
        await no(setVersion("state = 'RETIRED'"), /Only a published/, draft.id);
        await no(setVersion("state = 'PUBLISHED'"), /blueprint_version_state_check/, draft.id);
        await no(setVersion("number = 7"), /keeps its identity/, draft.id);
        await no(
          `INSERT INTO blueprint_versions (id, blueprint_id, category_id, version_id, number, state, created_by_id, edited_by_id, updated_at)
           SELECT gen_random_uuid(), blueprint_id, category_id, version_id, 9, 'PUBLISHED', created_by_id, edited_by_id, now()
             FROM blueprint_versions WHERE id = $1`,
          /starts as a draft/,
        );
        await no(
          `INSERT INTO blueprint_versions (id, blueprint_id, category_id, version_id, number, subjects, created_by_id, edited_by_id, updated_at)
           SELECT gen_random_uuid(), blueprint_id, category_id, version_id, 9, subjects, created_by_id, edited_by_id, now()
             FROM blueprint_versions WHERE id = $1`,
          /blueprint_version_one_draft/,
          draft.id,
        );
        // Papers: the template is fixed, published when copied, and the only source of changes.
        await no(changePaper("blueprint_version_id = NULL"), /keeps the template/, paper.id);
        await no(changePaper("changes = ARRAY['OTHER']"), /exam_paper_changes_check/, paper.id);
        await no(copyPaper(`'${draft.id}'`), /only from a published template/, paper.id);
        await no(copyPaper("NULL"), /exam_paper_changes_check/, paper.id);
        await expectAccepted(tx, copyPaper(`'${live.id}'`), [paper.id]);
        await expectRefused(
          tx,
          "TRUNCATE blueprint_versions CASCADE",
          /permission denied|truncate/i,
        );
        // Discarding a draft takes its sections along.
        await expectAccepted(tx, "DELETE FROM blueprint_versions WHERE id = $1", [draft.id]);
      }, asMigrator);
  });
});
