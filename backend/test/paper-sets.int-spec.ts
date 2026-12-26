// Photon Exam Phase 6E over HTTP and PostgreSQL: the sets of a paper from preview to
// finalization, and leaving out questions the institution has used, in every way a
// paper can be made.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../src/database/prisma.service.js";
import { InstitutionAccess } from "../src/institutions/institution-access.service.js";
import { localDate, localMidnight } from "../src/institutions/institution.support.js";
import { readDraft, snapshotOf } from "../src/papers/paper-snapshot.js";
import { canonicalJson, sha256 } from "../src/questions/question-content.js";
import { expectAccepted, expectRefused, inRollback } from "./support/db.js";
import { body, examFixture, many, tag, type Json, type Place } from "./support/exam.js";

type Pin = { revisionId: string; itemId: string; generationId?: string | null };
type Used = {
  revisionId: string;
  itemId: string;
  uses: number;
  lastUsedAt: string;
  excluded: boolean;
  papers: { id: string; title: string; status: string; usedAt: string }[];
};
type Usage = { since: string | null; problem: string | null; items: Used[] };
type Reuse = { policy: string; paperIds?: string[] };
type Paper = {
  id: string;
  edit: number;
  status: string;
  digest: string;
  presented: number;
  total: number;
  setCount: number;
  sets: { label: string; order: number[] }[];
  reuse: { policy: string; paperIds: string[] };
  sections: { questions: { itemId: string; revisionId: string; passageId: string | null }[] }[];
};
type Saved = { id: string; edit: number; issues: string[] };
type Outcome = {
  state: string;
  sections: { section: number; questions: Pin[] }[];
  shortages: {
    reason: string;
    requested: number;
    available: number;
    usedBefore: number;
    blocked: number;
    inPaper: number;
  }[];
};
type Bank = {
  items: { id: string; revisionId: string; usage: Used | null }[];
  total: number;
  excluded: number;
  since: string | null;
};

const DAY = 86_400_000;
const base = "institution/papers";
const section = (questions: Pin[], more: Json = {}) => ({
  title: "Part A",
  instructions: "",
  marks: 400,
  negative: 100,
  questions: questions.map(({ revisionId, generationId }) => ({ revisionId, generationId })),
  ...more,
});
const draft = (at: Place, sections: Json[], more: Json = {}) => ({
  categoryId: at.categoryId,
  versionId: at.versionId,
  title: "Unit test " + tag(),
  subtitle: "",
  subjects: [],
  instructions: "Answer as directed.",
  expectedEdit: 0,
  sections,
  ...more,
});
const code = (response: { body: unknown }) => body<{ code: string }>(response).code;
const messages = (response: { body: unknown }) =>
  body<{ errors?: { messages: string[] }[] }>(response).errors?.flatMap((e) => e.messages) ?? [];
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const sorted = (list: readonly string[]) => list.toSorted();
/** Whole days before today, as an India Standard Time date. */
const daysAgo = (n: number) => localDate(new Date(Date.now() - n * DAY));

const request6e = (at: Place, sections: Json[], more: Json = {}) => ({
  categoryId: at.categoryId,
  versionId: at.versionId,
  subjects: [],
  sections: sections.map((s) => ({ questions: [], ...s })),
  ...more,
});
const picked = (o: Outcome) => o.sections.flatMap((s) => s.questions.map((q) => q.itemId));
const items = (list: { itemId: string }[]) => list.map((q) => q.itemId);
const start = (days: number) => localMidnight(daysAgo(days))!;
const before = (instant: Date) => new Date(instant.getTime() - 1);

describe("Sets of a paper and questions used before", () => {
  let db: PrismaService;
  let owner: string;
  let ownerId: string;
  const { current, api, institution, staff, cancel, revoke, place, questions, shared, supersede } =
    examFixture();
  type Institution = Awaited<ReturnType<typeof institution>>;

  beforeAll(() => {
    ({ db, owner, ownerId } = current());
  });

  const create = async (cookie: string, payload: Json) =>
    body<Saved>(await api("post", base, cookie, payload).expect(201));
  const read = async (cookie: string, id: string) =>
    body<Paper>(await api("get", `${base}/${id}`, cookie).expect(200));
  const confirm = (cookie: string, p: Pick<Paper, "id" | "edit" | "digest">) =>
    api("post", `${base}/${p.id}/finalize`, cookie, { expectedEdit: p.edit, digest: p.digest });
  const finalize = async (cookie: string, id: string) => {
    const preview = await read(cookie, id);
    await confirm(cookie, preview).expect(200);
    return preview;
  };
  const usageOf = async (cookie: string, at: Place, list: Pin[], reuse: Reuse) =>
    body<Usage>(
      await api("post", `${base}/usage`, cookie, {
        categoryId: at.categoryId,
        versionId: at.versionId,
        reuse,
        questions: list.map((q) => q.revisionId),
      }).expect(200),
    );
  const draw = (cookie: string, payload: Json) =>
    api("post", `${base}/draws`, cookie, { requestKey: randomUUID(), ...payload });
  const drawn = async (cookie: string, payload: Json) =>
    body<Outcome>(await draw(cookie, payload).expect(200));
  const bank = async (cookie: string, at: Place, reuse: Reuse, more = "") =>
    body<Bank>(
      await api(
        "get",
        `institution/question-bank/questions?categoryId=${at.categoryId}&versionId=${at.versionId}&reusePolicy=${reuse.policy}` +
          (reuse.paperIds ? `&reusePaperIds=${reuse.paperIds.join()}` : "") +
          more,
        cookie,
      ).expect(200),
    );

  /** A paper finalized at a chosen moment, by the database's own rules. */
  async function used(a: Institution, at: Place, list: Pin[], when: Date, archived = false) {
    const { id } = await create(a.cookie, draft(at, [section(list)]));
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE exam_papers SET status = 'FINAL', finalized_at = ${when}, finalized_by_id = ${a.userId}::uuid WHERE id = ${id}::uuid`;
      await tx.paperSnapshot.create({
        data: { paperId: id, digest: "0".repeat(64), content: { v: 1, presented: list.length } },
      });
      await tx.questionUsage.createMany({
        data: list.map(({ itemId, revisionId }) => ({
          paperId: id,
          itemId,
          revisionId,
          institutionId: a.id,
          usedAt: when,
        })),
      });
    });
    if (archived) await api("post", `${base}/${id}/archive`, a.cookie).expect(200);
    return id;
  }
  const syllabusOf = async (at: Place) =>
    (
      await db.syllabusVersion.findUniqueOrThrow({
        where: { id: at.versionId },
        select: { syllabus: true },
      })
    ).syllabus;
  /** Enters the dates of the academic year, as an administrator does. */
  const yearOf = async (at: Place, startsOn: string | null, endsOn: string | null) => {
    const { id, name, edit } = await syllabusOf(at);
    return api("patch", `admin/taxonomy/syllabi/${id}`, owner, {
      name,
      startsOn,
      endsOn,
      expectedEdit: edit,
    });
  };

  describe("sets", () => {
    it("previews and freezes one to four sets of the same questions", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      for (const setCount of [undefined, 1, 2, 3, 4]) {
        const single = await questions(at, many(8));
        const group = await shared(at, many(3));
        const all = [...single.slice(0, 4), ...group, ...single.slice(4)];
        const { id, issues } = await create(
          a.cookie,
          draft(
            at,
            [section(all.slice(0, 7)), section(all.slice(7), { marks: 200, answerCount: 3 })],
            setCount ? { setCount } : {},
          ),
        );
        expect(issues).toEqual([]);
        const preview = await read(a.cookie, id);
        const count = setCount ?? 1;
        expect(preview).toMatchObject({ setCount: count, presented: 11, total: 3400 });
        expect(preview.sets.map((s) => s.label)).toEqual(["A", "B", "C", "D"].slice(0, count));
        expect(preview.sets[0].order).toEqual(upTo(11));
        expect(new Set(preview.sets.map((s) => s.order.join())).size).toBe(count);
        for (const { order } of preview.sets) {
          expect(order.slice(0, 7).toSorted((x, y) => x - y)).toEqual(upTo(7));
          expect(order.slice(7).toSorted((x, y) => x - y)).toEqual([8, 9, 10, 11]);
          const passage = order.indexOf(5);
          expect(order.slice(passage, passage + 3)).toEqual([5, 6, 7]);
        }
        // Reading again shows the same orders, and finalizing keeps exactly those.
        expect(await read(a.cookie, id)).toEqual(preview);
        await confirm(a.cookie, preview).expect(200);
        const final = await read(a.cookie, id);
        expect(final.sets).toEqual(preview.sets);
        expect(final.sections.flatMap((s) => items(s.questions))).toEqual(items(all));
        const { content, digest } = await db.paperSnapshot.findUniqueOrThrow({
          where: { paperId: id },
        });
        expect(content).toMatchObject({ v: 3, sets: preview.sets });
        expect(sha256(canonicalJson(content))).toBe(digest);
        // One use for each question, however many sets print it.
        expect(await db.questionUsage.count({ where: { paperId: id } })).toBe(11);
        const log = await db.auditLog.findFirstOrThrow({
          where: { targetId: id, action: "paper.finalize" },
        });
        expect(log.metadata).toMatchObject({ sets: count });
      }
    });

    it("keeps options, marks and answers out of the orders", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(6));
      const { id } = await create(a.cookie, draft(at, [section(list)], { setCount: 4 }));
      const { sets, sections } = await read(a.cookie, id);
      for (const set of sets) expect(Object.keys(set).toSorted()).toEqual(["label", "order"]);
      // Each question's content is stored once and shared by every set.
      expect(sections[0].questions).toHaveLength(6);
      expect(JSON.stringify(sets)).not.toMatch(/SECRET|answer/);
    });

    it("changes no order while the sections stay the same, and only on request otherwise", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const other = await institution([at.categoryId]);
      const list = await questions(at, many(12));
      const payload = draft(at, [section(list.slice(0, 11))], { setCount: 3 });
      const { id } = await create(a.cookie, payload);
      const first = await read(a.cookie, id);
      const save = async (change: Json, expectedEdit: number) =>
        api("put", `${base}/${id}`, a.cookie, { ...payload, ...change, expectedEdit }).expect(200);

      // A new title leaves every order alone but makes the preview out of date.
      await save({ title: "Renamed" }, 1);
      const renamed = await read(a.cookie, id);
      expect(renamed.sets).toEqual(first.sets);
      expect(renamed.digest).not.toBe(first.digest);
      expect(code(await confirm(a.cookie, first).expect(409))).toBe("edit_conflict");
      expect(code(await confirm(a.cookie, { ...first, edit: 2 }).expect(409))).toBe(
        "stale_preview",
      );

      // Another question means other orders, and the preview read before is refused.
      await save({ sections: [section(list)] }, 2);
      const longer = await read(a.cookie, id);
      expect(longer.sets[1].order).toHaveLength(12);
      expect(code(await confirm(a.cookie, { ...renamed, edit: 3 }).expect(409))).toBe(
        "stale_preview",
      );
      // The number of sets is part of what was confirmed.
      await save({ sections: [section(list)], setCount: 4 }, 3);
      const four = await read(a.cookie, id);
      expect(four.sets.slice(0, 3)).toEqual(longer.sets);
      expect(code(await confirm(a.cookie, { ...longer, edit: 4 }).expect(409))).toBe(
        "stale_preview",
      );

      const shuffle = (cookie: string, expectedEdit: number) =>
        api("post", `${base}/${id}/shuffle`, cookie, { expectedEdit });
      expect((await shuffle(a.cookie, 4).expect(200)).body).toEqual({ id, edit: 5 });
      const again = await read(a.cookie, id);
      expect(again.sets[0]).toEqual(four.sets[0]);
      expect(again.sets.slice(1)).not.toEqual(four.sets.slice(1));
      expect(code(await confirm(a.cookie, { ...four, edit: 5 }).expect(409))).toBe("stale_preview");
      expect(code(await shuffle(a.cookie, 4).expect(409))).toBe("edit_conflict");
      await shuffle(other.cookie, 5).expect(404);
      expect(await db.auditLog.count({ where: { targetId: id, action: "paper.shuffle" } })).toBe(1);

      await confirm(a.cookie, again).expect(200);
      expect(code(await shuffle(a.cookie, 5).expect(409))).toBe("paper_finalized");
      expect((await read(a.cookie, id)).sets).toEqual(again.sets);
    });

    it("explains when too few different orders exist, and never repeats one", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const pair = await questions(at, many(2));
      const group = await shared(at, many(4));
      const cases: [Json[], number, number, RegExp][] = [
        [[section(pair.slice(0, 1)), section(pair.slice(1))], 2, 1, /only one set/],
        [[section(group)], 4, 1, /only one set/],
        [[section(pair)], 3, 2, /at most 2 different sets, not 3/],
        [[section([...group, pair[0]])], 4, 2, /at most 2 different sets, not 4/],
      ];
      for (const [sections, setCount, possible, text] of cases) {
        const payload = draft(at, sections, { setCount });
        const { id, issues } = await create(a.cookie, payload);
        expect(issues).toEqual([expect.stringMatching(text)]);
        const preview = await read(a.cookie, id);
        expect(preview.sets).toHaveLength(possible);
        const refused = await confirm(a.cookie, preview).expect(409);
        expect(code(refused)).toBe("incomplete");
        expect(messages(refused)).toEqual([expect.stringMatching(text)]);
        // With as many as it allows, the paper is ready.
        const { body: saved } = await api("put", `${base}/${id}`, a.cookie, {
          ...payload,
          setCount: possible,
          expectedEdit: 1,
        }).expect(200);
        expect(saved).toMatchObject({ issues: [] });
      }
    });

    it("keeps its settings when older code saves a paper without them", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(5));
      const payload = draft(at, [section(list)]);
      const { id } = await create(a.cookie, {
        ...payload,
        setCount: 2,
        reuse: { policy: "USED" },
      });
      const { sets } = await read(a.cookie, id);
      await api("put", `${base}/${id}`, a.cookie, { ...payload, expectedEdit: 1 }).expect(200);
      expect(await read(a.cookie, id)).toMatchObject({
        setCount: 2,
        sets,
        reuse: { policy: "USED", paperIds: [] },
      });
      for (const setCount of [0, 5, 1.5, "2"])
        await api("put", `${base}/${id}`, a.cookie, {
          ...payload,
          setCount,
          expectedEdit: 2,
        }).expect(400);
    });

    it("reads a paper finalized in Phase 6D as one set", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(3));
      const id = await used(a, at, list, new Date());
      const { content } = await db.paperSnapshot.findUniqueOrThrow({ where: { paperId: id } });
      expect(content).toEqual({ v: 1, presented: 3 });
      // Its content in this fixture is not a whole paper; the library reads the row alone.
      const { body: library } = await api("get", base + "?status=USED", a.cookie).expect(200);
      expect(library).toMatchObject({ total: 1, items: [{ id, setCount: 1, status: "FINAL" }] });
    });

    it("reads, archives and copies a whole paper that Phase 6D finalized", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = [...(await questions(at, many(3))), ...(await shared(at, many(2)))];
      const { id } = await create(a.cookie, draft(at, [section(list)]));
      const preview = await read(a.cookie, id);
      // What Phase 6D stored: the same content under version 1, without sets, history and
      // logo, and with the footer of that time.
      const {
        sets: _sets,
        reuse: _reuse,
        logo: _logo,
        ...content
      } = snapshotOf((await db.$transaction((tx) => readDraft(tx, id)))!, {
        name: "Institution of Phase 6D",
        logo: null,
      });
      const old = { ...content, v: 1, footer: "Powered by Photon Educare" };
      const digest = sha256(canonicalJson(old));
      const when = new Date();
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE exam_papers SET status = 'FINAL', finalized_at = ${when}, finalized_by_id = ${a.userId}::uuid WHERE id = ${id}::uuid`;
        await tx.paperSnapshot.create({ data: { paperId: id, digest, content: old } });
        await tx.questionUsage.createMany({
          data: list.map((q) => ({ ...q, paperId: id, institutionId: a.id, usedAt: when })),
        });
      });
      const final = await read(a.cookie, id);
      expect(final).toMatchObject({
        status: "FINAL",
        digest,
        institutionName: "Institution of Phase 6D",
        logo: null,
        footer: "Powered by Photon Educare",
        setCount: 1,
        sets: [{ label: "A", order: upTo(5) }],
        reuse: { policy: "ALL", paperIds: [] },
      });
      expect(final.sections.flatMap((s) => items(s.questions))).toEqual(items(list));
      expect(final.sections[0].questions.map((q) => q.passageId)).toEqual(
        preview.sections[0].questions.map((q) => q.passageId),
      );
      // Confirming it again is answered as before, and it can be archived and restored.
      await confirm(a.cookie, { id, edit: 1, digest }).expect(200);
      await api("post", `${base}/${id}/archive`, a.cookie).expect(200);
      await api("post", `${base}/${id}/restore`, a.cookie).expect(200);
      expect((await read(a.cookie, id)).digest).toBe(digest);
      const copy = body<Saved>(
        await api("post", `${base}/${id}/duplicate`, a.cookie, {
          requestKey: randomUUID(),
        }).expect(201),
      );
      expect(await read(a.cookie, copy.id)).toMatchObject({ status: "DRAFT", setCount: 1 });
      await finalize(a.cookie, copy.id);
      const { items: now } = await usageOf(a.cookie, at, list, { policy: "USED" });
      expect(now.map((u) => [u.uses, u.excluded])).toEqual(list.map(() => [2, true]));
    });

    it("is held to the same rules by the database", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(4));
      const { id } = await create(
        a.cookie,
        draft(at, [section(list.slice(0, 2)), section(list.slice(2))], { setCount: 2 }),
      );
      const attempt = (sets: unknown, rule: RegExp | null) =>
        inRollback(async (tx) => {
          await expectAccepted(
            tx,
            `UPDATE exam_papers SET status = 'FINAL', finalized_at = now(), finalized_by_id = '${a.userId}' WHERE id = $1`,
            [id],
          );
          await expectAccepted(
            tx,
            "INSERT INTO paper_snapshots (paper_id, digest, content) VALUES ($1, repeat('0', 64), $2)",
            [id, JSON.stringify({ v: 2, ...(sets === undefined ? {} : { sets }) })],
          );
          await expectAccepted(
            tx,
            `INSERT INTO question_usages (paper_id, item_id, revision_id, institution_id, used_at)
             SELECT q.paper_id, q.item_id, q.revision_id, p.institution_id, p.finalized_at
               FROM paper_placements q JOIN exam_papers p ON p.id = q.paper_id WHERE p.id = $1`,
            [id],
          );
          const commit = "SET CONSTRAINTS ALL IMMEDIATE";
          await (rule ? expectRefused(tx, commit, rule) : expectAccepted(tx, commit));
        });
      const A = { label: "A", order: [1, 2, 3, 4] };
      const b = (order: number[], label = "B") => ({ label, order });
      const count = /needs the order of each of its sets/;
      const own = /needs its own order of the same questions/;
      await attempt([A, b([2, 1, 3, 4])], null);
      await attempt(undefined, count);
      await attempt([A], count);
      await attempt([A, b([2, 1, 3, 4]), b([1, 2, 4, 3], "C")], count);
      await attempt("two", count);
      await attempt([A, b([1, 2, 3, 4])], own); // alike
      await attempt([b([2, 1, 3, 4], "A"), b([1, 2, 3, 4])], own); // set A reordered
      await attempt([A, b([2, 1, 3, 4], "C")], own);
      await attempt([A, b([3, 2, 1, 4])], own); // across sections
      await attempt([A, b([1, 1, 3, 4])], own);
      await attempt([A, b([2, 1, 3])], own);
      await attempt([A, b([2, 1, 3, 4, 5])], own);
    });
  });

  describe("questions used before", () => {
    /** One question for each age, the newest first, and one never used. */
    async function aged(...ages: Date[]) {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(ages.length + 1));
      const papers = [];
      for (const [i, when] of ages.entries()) papers.push(await used(a, at, [list[i]], when));
      return { at, a, list, papers };
    }

    /** The same answer wherever a question can enter a paper. */
    async function everywhere(
      { at, a, list }: { at: Place; a: Institution; list: Pin[] },
      reuse: Reuse,
      left: Pin[],
    ) {
      const out = sorted(items(list.filter((q) => !left.includes(q))));
      const usage = await usageOf(a.cookie, at, list, reuse);
      expect(usage.problem).toBeNull();
      expect(sorted(items(usage.items.filter((u) => u.excluded)))).toEqual(out);
      // Choosing by hand: hidden and counted, or listed and marked.
      const hidden = await bank(a.cookie, at, reuse);
      expect(sorted(hidden.items.map((q) => q.id))).toEqual(sorted(items(left)));
      expect(hidden).toMatchObject({ total: left.length, excluded: out.length });
      const all = await bank(a.cookie, at, reuse, "&showUsed=true");
      expect(all.total).toBe(list.length);
      expect(sorted(all.items.filter((q) => q.usage?.excluded).map((q) => q.id))).toEqual(out);
      // At random: exactly the rest can be drawn, and not one more.
      const rules = (count: number) => request6e(at, [{ rules: [{ count }] }], { reuse });
      const { body: supply } = await api(
        "post",
        `${base}/draws/availability`,
        a.cookie,
        rules(1),
      ).expect(200);
      expect(supply).toMatchObject({
        items: [{ available: left.length, usedBefore: out.length }],
      });
      expect(sorted(picked(await drawn(a.cookie, rules(left.length))))).toEqual(
        sorted(items(left)),
      );
      expect(await drawn(a.cookie, rules(left.length + 1))).toMatchObject({
        state: "INFEASIBLE",
        sections: [],
        shortages: [
          {
            reason: "SUPPLY",
            requested: left.length + 1,
            available: left.length,
            usedBefore: out.length,
          },
        ],
      });
      // In a paper: saved with a warning that names them, and never finalized.
      const { id, issues } = await create(a.cookie, draft(at, [section(list)], { reuse }));
      const preview = await read(a.cookie, id);
      const refused = await confirm(a.cookie, preview);
      const numbers = list.flatMap((q, i) => (out.includes(q.itemId) ? [i + 1] : []));
      expect(issues).toEqual([
        expect.stringMatching(new RegExp(`^Questions? ${numbers.join(", ")} `)),
      ]);
      expect(refused.status).toBe(409);
      expect(code(refused)).toBe("incomplete");
      expect(messages(refused)).toEqual(issues);
      expect(await db.questionUsage.count({ where: { paperId: id } })).toBe(0);
      await api("post", `${base}/${id}/discard`, a.cookie, { expectedEdit: 1 }).expect(200);
    }

    it("leaves out exactly the last 30 or 90 days, from midnight in India", async () => {
      const case30 = await aged(new Date(), start(30), before(start(30)));
      await everywhere(case30, { policy: "DAYS_30" }, case30.list.slice(2));
      expect((await usageOf(case30.a.cookie, case30.at, [], { policy: "DAYS_30" })).since).toBe(
        daysAgo(30),
      );
      const case90 = await aged(before(start(30)), start(90), before(start(90)));
      await everywhere(case90, { policy: "DAYS_90" }, case90.list.slice(2));
    });

    it("leaves out any use, or only that of chosen papers", async () => {
      const f = await aged(new Date(), new Date(Date.now() - 900 * DAY), start(50));
      await everywhere(f, { policy: "USED" }, f.list.slice(3));
      await everywhere(
        f,
        { policy: "PAPERS", paperIds: [f.papers[0], f.papers[1]] },
        f.list.slice(2),
      );
    });

    it("leaves nothing out unless asked, but tells what was used", async () => {
      const { at, a, list, papers } = await aged(new Date(), start(50));
      const plain = await bank(a.cookie, at, { policy: "ALL" });
      expect(plain).toMatchObject({ total: 3, excluded: 0, since: null });
      expect(plain.items.find((q) => q.id === list[1].itemId)?.usage).toEqual({
        uses: 1,
        lastUsedAt: start(50).toISOString(),
        excluded: false,
        papers: [
          {
            id: papers[1],
            title: expect.stringMatching(/^Unit test/),
            status: "FINAL",
            usedAt: start(50).toISOString(),
          },
        ],
      });
      expect(plain.items.find((q) => q.id === list[2].itemId)?.usage).toBeNull();
      expect(
        picked(await drawn(a.cookie, request6e(at, [{ rules: [{ count: 3 }] }]))),
      ).toHaveLength(3);
      const { id, issues } = await create(a.cookie, draft(at, [section(list)]));
      expect(issues).toEqual([]);
      await finalize(a.cookie, id);
      const { items: now } = await usageOf(a.cookie, at, list, { policy: "ALL" });
      expect(now.map((u) => u.uses).toSorted((x, y) => x - y)).toEqual([1, 2, 2]);
      const twice = now.find((u) => u.itemId === list[1].itemId)!;
      expect(twice.papers.map((p) => p.id)).toEqual([id, papers[1]]);
    });

    it("uses the dates entered for the academic year, and never guesses them", async () => {
      const f = await aged(new Date(), start(200), before(start(200)));
      const { at, a, list } = f;
      const reuse = { policy: "YEAR" };
      /** What the forms go by when they offer the choice or explain why it is missing. */
      const offered = async () => {
        const path = `institution/categories/${at.categoryId}`;
        const { syllabi } = body<{ syllabi: { versionId: string; yearStartsOn: string | null }[] }>(
          await api("get", path, a.cookie).expect(200),
        );
        return syllabi.find((s) => s.versionId === at.versionId)?.yearStartsOn;
      };
      const without = async () => {
        expect(await offered()).toBeNull();
        expect(await usageOf(a.cookie, at, list, reuse)).toMatchObject({
          since: null,
          problem: expect.stringMatching(/academic year are not entered/),
          items: [{ excluded: false }, { excluded: false }, { excluded: false }],
        });
        const rules = request6e(at, [{ rules: [{ count: 1 }] }], { reuse });
        expect(code(await draw(a.cookie, rules).expect(400))).toBe("academic_year_unset");
        const list400 = await api(
          "get",
          `institution/question-bank/questions?categoryId=${at.categoryId}&versionId=${at.versionId}&reusePolicy=YEAR`,
          a.cookie,
        ).expect(400);
        expect(code(list400)).toBe("academic_year_unset");
        // The draft is kept, but cannot be finalized as if nothing had been used.
        const { id, issues } = await create(
          a.cookie,
          draft(at, [section(list.slice(3))], { reuse }),
        );
        expect(issues).toEqual([expect.stringMatching(/academic year are not entered/)]);
        const refused = await confirm(a.cookie, await read(a.cookie, id)).expect(409);
        expect(messages(refused)).toEqual(issues);
      };
      await without();
      expect((await yearOf(at, daysAgo(200), daysAgo(-100))).status).toBe(200);
      await everywhere(f, reuse, list.slice(2));
      expect((await usageOf(a.cookie, at, [], reuse)).since).toBe(daysAgo(200));
      expect(await offered()).toBe(daysAgo(200));
      // Its first and last day belong to it.
      expect((await yearOf(at, daysAgo(0), daysAgo(-1))).status).toBe(200);
      await everywhere(f, reuse, list.slice(1));
      expect((await yearOf(at, daysAgo(199), daysAgo(0))).status).toBe(200);
      await everywhere(f, reuse, list.slice(1));
      // A year that is over, or has not begun, is not the current one.
      expect((await yearOf(at, daysAgo(200), daysAgo(1))).status).toBe(200);
      await without();
      expect((await yearOf(at, daysAgo(-1), daysAgo(-300))).status).toBe(200);
      await without();
    });

    it("takes the running year of the programme for a syllabus that has not begun", async () => {
      const f = await aged(start(10), before(start(10)));
      expect((await yearOf(f.at, daysAgo(-20), daysAgo(-300))).status).toBe(200);
      const { programmeId } = await syllabusOf(f.at);
      const running = {
        programmeId,
        academicYear: "2025-26",
        name: "Last year",
        startsOn: daysAgo(10),
        endsOn: daysAgo(-19),
      };
      await api("post", "admin/taxonomy/syllabi", owner, running).expect(201);
      await everywhere(f, { policy: "YEAR" }, f.list.slice(1));
      // Another programme's dates say nothing about this one.
      const elsewhere = await aged(new Date());
      expect(
        (await usageOf(elsewhere.a.cookie, elsewhere.at, [], { policy: "YEAR" })).problem,
      ).toMatch(/not entered/);
    });

    it("follows a question across its revisions", async () => {
      const { at, a, list } = await aged(new Date());
      const revisionId = await supersede(list[0]);
      const now = [{ ...list[0], revisionId }, list[1]];
      await everywhere({ at, a, list: now }, { policy: "USED" }, now.slice(1));
    });

    it("counts archived papers, and never drafts, previews, copies or draws", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(4));
      await used(a, at, [list[0]], new Date(), true);
      const { id } = await create(a.cookie, draft(at, [section([list[1]])]));
      await read(a.cookie, id);
      await api("post", `${base}/${id}/duplicate`, a.cookie, { requestKey: randomUUID() }).expect(
        201,
      );
      await drawn(a.cookie, request6e(at, [{ rules: [{ count: 4 }] }]));
      await everywhere({ at, a, list }, { policy: "USED" }, list.slice(1));
    });

    it("never lets one institution's history touch another's", async () => {
      const at = await place();
      const foreign = await place();
      const a = await institution([at.categoryId, foreign.categoryId]);
      const b = await institution([at.categoryId]);
      const list = await questions(at, many(3));
      const [far] = await questions(foreign, many(1));
      const theirs = await used(b, at, list.slice(0, 2), new Date());
      const own = await used(a, at, [list[2]], new Date());
      const elsewhere = await used(a, foreign, [far], new Date());
      await everywhere({ at, a, list }, { policy: "USED" }, list.slice(0, 2));
      await everywhere({ at, a: b, list }, { policy: "USED" }, list.slice(2));
      const seen = await usageOf(a.cookie, at, list, { policy: "ALL" });
      expect(seen.items).toMatchObject([
        { itemId: list[2].itemId, uses: 1, excluded: false, papers: [{ id: own }] },
      ]);
      const listed = await bank(a.cookie, at, { policy: "ALL" });
      expect(listed.items.filter((q) => q.usage).map((q) => q.id)).toEqual([list[2].itemId]);
      // Nor can their paper be named, one of another category, a draft or none at all.
      const { id: open } = await create(a.cookie, draft(at, [section([list[0]])]));
      for (const paperId of [theirs, elsewhere, open, randomUUID()]) {
        const reuse = { policy: "PAPERS", paperIds: [own, paperId] };
        for (const refused of [
          await draw(a.cookie, request6e(at, [{ rules: [{ count: 1 }] }], { reuse })),
          await api("post", base, a.cookie, draft(at, [section(list)], { reuse })),
        ]) {
          expect(refused.status).toBe(400);
          expect(code(refused)).toBe("papers_unknown");
        }
      }
      for (const reuse of [
        { policy: "PAPERS" },
        { policy: "PAPERS", paperIds: [] },
        { policy: "USED", paperIds: [own] },
        { policy: "SOMETIMES" },
        { policy: "PAPERS", paperIds: Array.from({ length: 51 }, () => randomUUID()) },
      ])
        await api("post", base, a.cookie, draft(at, [section(list)], { reuse })).expect(400);
    });

    it("never draws a passage with a question that was used", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const group = await shared(at, many(3));
      const fresh = await shared(at, many(3));
      const { id: earlier } = await create(a.cookie, draft(at, [section([group[1]])]));
      await finalize(a.cookie, earlier);
      // The rest of the passage was not used, and is not recorded as if it had been.
      expect(items(await db.questionUsage.findMany({ where: { paperId: earlier } }))).toEqual([
        group[1].itemId,
      ]);
      const reuse = { policy: "DAYS_30" };
      const rules = (count: number) => request6e(at, [{ rules: [{ count }] }], { reuse });
      for (let i = 0; i < 5; i++)
        expect(sorted(picked(await drawn(a.cookie, rules(3))))).toEqual(sorted(items(fresh)));
      expect(await drawn(a.cookie, rules(4))).toMatchObject({
        state: "INFEASIBLE",
        shortages: [{ usedBefore: 1, blocked: 2 }],
      });
    });

    it("replaces one question or redraws a section without the used ones", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(6));
      await used(a, at, list.slice(0, 3), new Date());
      const reuse = { policy: "USED" };
      const replace = (questionsInPaper: Pin[], out: Pin[]) =>
        drawn(
          a.cookie,
          request6e(at, [{ questions: questionsInPaper.map((q) => q.revisionId) }], {
            reuse,
            replace: { section: 0, questions: out.map((q) => ({ revisionId: q.revisionId })) },
          }),
        );
      // Two used questions of a draft give way to two of the three that are left.
      const both = await replace([list[0], list[1], list[3]], [list[0], list[1]]);
      expect(sorted(picked(both))).toEqual(sorted(items([list[4], list[5]])));
      // With all three left in the paper there is nothing to replace a used one with.
      expect(await replace([list[0], ...list.slice(3)], [list[0]])).toMatchObject({
        state: "INFEASIBLE",
        shortages: [{ requested: 1, available: 0, usedBefore: 2 }],
      });
      const redraw = request6e(at, [{ rules: [{ count: 3 }] }], {
        reuse,
        avoid: items(list.slice(3)),
      });
      expect(sorted(picked(await drawn(a.cookie, redraw)))).toEqual(sorted(items(list.slice(3))));
    });

    it("tells what a copy may not reuse, and leaves the choice to the institution", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(4));
      const { id } = await create(
        a.cookie,
        draft(at, [section(list)], { setCount: 3, reuse: { policy: "DAYS_30" } }),
      );
      const source = await finalize(a.cookie, id);
      const requestKey = randomUUID();
      const copy = async () =>
        body<{ id: string; usedBefore: number; unavailable: number }>(
          await api("post", `${base}/${id}/duplicate`, a.cookie, { requestKey }).expect(201),
        );
      const made = await copy();
      expect(made).toMatchObject({ usedBefore: 4, unavailable: 0 });
      expect(await copy()).toEqual(made);
      const twin = await read(a.cookie, made.id);
      expect(twin).toMatchObject({ setCount: 3, reuse: { policy: "DAYS_30" }, presented: 4 });
      // Its sets have orders of their own; the source keeps the ones it was finalized with.
      expect(twin.sets[0]).toEqual(source.sets[0]);
      expect((await read(a.cookie, id)).sets).toEqual(source.sets);
      const seeds = await db.examPaper.findMany({
        where: { id: { in: [id, made.id] } },
        select: { setSeed: true },
      });
      expect(new Set(seeds.map((s) => s.setSeed)).size).toBe(2);
      expect(messages(await confirm(a.cookie, twin).expect(409))).toEqual([
        "Questions 1, 2, 3, 4 were used in the last 30 days. Replace or remove them, or change which used questions this paper leaves out.",
      ]);
      // Allowing used questions again is an explicit change of the draft.
      await api("put", `${base}/${made.id}`, a.cookie, {
        ...draft(at, [section(list)]),
        reuse: { policy: "ALL" },
        expectedEdit: 1,
      }).expect(200);
      await finalize(a.cookie, made.id);
      expect(await db.questionUsage.count({ where: { itemId: list[0].itemId } })).toBe(2);
    });

    it("lets only one of two papers use a question when both are finalized at once", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(5));
      const papers = [];
      for (const own of [list.slice(0, 3), list.slice(2)]) {
        const { id } = await create(
          a.cookie,
          draft(at, [section(own)], { reuse: { policy: "USED" }, setCount: 4 }),
        );
        papers.push(await read(a.cookie, id));
      }
      const results = await Promise.all(papers.map((p) => confirm(a.cookie, p)));
      expect(results.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([200, 409]);
      const refused = results.find((r) => r.status === 409)!;
      expect(messages(refused)).toEqual([expect.stringMatching(/^Question [13] was used before/)]);
      expect(await db.questionUsage.count({ where: { institutionId: a.id } })).toBe(3);
      // Repeating the one that succeeded records nothing more.
      const winner = papers[results.findIndex((r) => r.status === 200)];
      await Promise.all([confirm(a.cookie, winner), confirm(a.cookie, winner)]);
      expect(await db.questionUsage.count({ where: { institutionId: a.id } })).toBe(3);
    });

    it("draws again when a chosen question is used before the selection is recorded", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(3));
      const access = current().app.get(InstitutionAccess);
      const write = access.write.bind(access);
      let raced = false;
      vi.spyOn(access, "write").mockImplementation(async (req, work) => {
        // Two of three are chosen, so using two of them always reaches a chosen one.
        if (!raced) {
          raced = true;
          await used(a, at, list.slice(0, 2), new Date());
        }
        return write(req, work);
      });
      const rules = (count: number) =>
        request6e(at, [{ rules: [{ count }] }], { reuse: { policy: "USED" } });
      expect(await drawn(a.cookie, rules(2))).toMatchObject({
        state: "INFEASIBLE",
        shortages: [{ requested: 2, available: 1, usedBefore: 2 }],
      });
      const generation = await db.paperGeneration.findFirstOrThrow({
        where: { institutionId: a.id },
      });
      expect(generation.criteria).toMatchObject({
        reuse: { policy: "USED", paperIds: [], since: null },
      });
    });

    it("applies to a paper from a template, before and after it is drawn", async () => {
      const at = await place();
      const a = await institution([at.categoryId]);
      const list = await questions(at, many(4));
      const admin = "admin/blueprints";
      const { id: versionId, edit } = body<Saved>(
        await api("post", admin, owner, {
          name: "Template " + tag(),
          categoryId: at.categoryId,
          versionId: at.versionId,
        }).expect(201),
      );
      const { questions: _none, ...plan } = section([], { rules: [{ count: 3 }] });
      const saved = body<Saved>(
        await api("put", `${admin}/versions/${versionId}`, owner, {
          description: "",
          source: "Fixture pattern",
          subjects: [],
          minutes: 45,
          instructions: "",
          maximum: 1200,
          sections: [plan],
          expectedEdit: edit,
        }).expect(200),
      );
      await api("post", `${admin}/versions/${versionId}/publish`, owner, {
        expectedEdit: saved.edit,
      }).expect(200);
      await used(a, at, list.slice(0, 2), new Date());
      const supply = async (payload: Json) =>
        body<Json>(
          await api(
            "post",
            `institution/blueprints/${versionId}/availability`,
            a.cookie,
            payload,
          ).expect(200),
        );
      expect(await supply({})).toEqual({ state: "SELECTED", shortages: [] });
      const template = () => api("get", `institution/blueprints/${versionId}`, a.cookie);
      expect((await template().expect(200)).body).toMatchObject({ yearStartsOn: null });
      expect((await yearOf(at, daysAgo(5), daysAgo(-5))).status).toBe(200);
      expect((await template().expect(200)).body).toMatchObject({ yearStartsOn: daysAgo(5) });
      expect(await supply({ reuse: { policy: "DAYS_90" } })).toMatchObject({
        state: "INFEASIBLE",
        shortages: [{ requested: 3, available: 2, usedBefore: 2 }],
      });
      // What papers cannot be printed with does not count, and the template asks for no less.
      await questions(at, many(3, { text: "\u0c95\u0ca8\u0ccd\u0ca8\u0ca1" }));
      expect(await supply({ reuse: { policy: "DAYS_90" } })).toMatchObject({
        state: "INFEASIBLE",
        shortages: [{ requested: 3, available: 2, usedBefore: 2, unprintable: 3 }],
      });
      // Three sets of an expert paper that may reuse; the number of sets is not a change of it.
      const chosen = await drawn(a.cookie, request6e(at, [{ rules: [{ count: 3 }] }]));
      const { id } = await create(
        a.cookie,
        draft(at, [section(chosen.sections[0].questions, { rules: [{ count: 3 }] })], {
          blueprintVersionId: versionId,
          minutes: 45,
          instructions: "",
          setCount: 3,
        }),
      );
      const preview = await read(a.cookie, id);
      expect(preview).toMatchObject({ method: "EXPERT", changes: [], setCount: 3 });
      await confirm(a.cookie, preview).expect(200);
    });

    it("answers only a licensed, subscribed and active institution", async () => {
      const at = await place();
      const list = await questions(at, many(3));
      const end: [(a: Institution) => Promise<unknown>, number][] = [
        [(a) => cancel(a.id), 403],
        [
          // Its period ran out: only the ended one is left.
          async (a) => {
            await cancel(a.id);
            await db.institutionSubscription.create({
              data: {
                institutionId: a.id,
                startsAt: new Date(Date.now() - 2 * DAY),
                endsAt: new Date(Date.now() - 1000),
                createdById: ownerId,
              },
            });
          },
          403,
        ],
        [
          (a) =>
            db.institution.update({
              where: { id: a.id },
              data: { status: "SUSPENDED", suspendedAt: new Date() },
            }),
          403,
        ],
        [(a) => revoke(a.id, at.categoryId), 404],
      ];
      for (const [stop, status] of end) {
        const a = await institution([at.categoryId]);
        const { id } = await create(a.cookie, draft(at, [section(list)], { setCount: 2 }));
        const preview = await read(a.cookie, id);
        await stop(a);
        const ask = {
          categoryId: at.categoryId,
          versionId: at.versionId,
          reuse: { policy: "USED" },
          questions: [],
        };
        await api("post", `${base}/usage`, a.cookie, ask).expect(status);
        await api("post", `${base}/${id}/shuffle`, a.cookie, { expectedEdit: 1 }).expect(status);
        await confirm(a.cookie, preview).expect(status);
        expect(await db.questionUsage.count({ where: { paperId: id } })).toBe(0);
      }
      const ask = { ...at, offerings: undefined, reuse: { policy: "USED" }, questions: [] };
      for (const [path, payload] of [
        [`${base}/usage`, ask],
        [`${base}/${randomUUID()}/shuffle`, { expectedEdit: 1 }],
      ] as const) {
        await api("post", path, undefined, payload).expect(401);
        await api("post", path, owner, payload).expect(403);
      }
    });
  });

  describe("dates of the academic year", () => {
    it("are entered by those who manage the syllabus, both or neither, and audited", async () => {
      const at = await place();
      const { id } = await syllabusOf(at);
      const set = (startsOn: unknown, endsOn: unknown, expectedEdit = 0, cookie = owner) =>
        api("patch", `admin/taxonomy/syllabi/${id}`, cookie, {
          name: "Syllabus",
          startsOn,
          endsOn,
          expectedEdit,
        });
      const reader = await staff([]);
      await set("2026-04-01", "2027-03-31", 0, reader.cookie).expect(403);
      for (const [from, to] of [
        ["2026-04-01", null],
        [null, "2027-03-31"],
        ["2026-04-01", undefined],
        ["2026-04-01", "2026-04-01"],
        ["2027-04-01", "2026-03-31"],
        ["2026-04-01", "2036-03-31"],
      ])
        expect(code(await set(from, to).expect(400))).toBe("invalid_period");
      for (const from of ["2026-02-30", "1 April 2026", "2026-04-01T00:00:00Z", 2026])
        await set(from, "2027-03-31").expect(400);
      const saved = body<Json>(await set("2026-04-01", "2027-03-31").expect(200));
      expect(saved).toMatchObject({ startsOn: "2026-04-01", endsOn: "2027-03-31", edit: 1 });
      const log = await db.auditLog.findFirstOrThrow({
        where: { targetId: id },
        orderBy: { createdAt: "desc" },
      });
      expect(log).toMatchObject({
        action: "taxonomy.syllabus.rename",
        metadata: { name: "Syllabus", startsOn: "2026-04-01", endsOn: "2027-03-31" },
      });
      // Renaming alone keeps them; null removes them.
      const renamed = await set(undefined, undefined, 1).expect(200);
      expect(renamed.body).toMatchObject({ startsOn: "2026-04-01", endsOn: "2027-03-31" });
      const { programmeId } = await syllabusOf(at);
      const next = (startsOn: string) =>
        api("post", "admin/taxonomy/syllabi", owner, {
          programmeId,
          academicYear: "2027-28",
          name: "Next",
          startsOn,
          endsOn: "2028-03-31",
        });
      const overlap = await next("2027-03-31").expect(400);
      expect(code(overlap)).toBe("invalid_period");
      expect(body<{ message?: string; detail?: string }>(overlap)).toMatchObject({
        code: "invalid_period",
      });
      expect((await next("2027-04-01").expect(201)).body).toMatchObject({
        startsOn: "2027-04-01",
        endsOn: "2028-03-31",
      });
      expect((await set(null, null, 2).expect(200)).body).toMatchObject({
        startsOn: null,
        endsOn: null,
      });
    });
  });
});
