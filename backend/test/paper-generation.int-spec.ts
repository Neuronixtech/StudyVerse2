// Photon Exam Phase 6B random question selection over HTTP and PostgreSQL: academic
// filters, difficulty numbers, manual and drawn questions together, shared passages,
// shortages, replacement, replay, access checks before and at the moment of recording,
// and the database's own rules. Synthetic fixtures only.
import { randomInt, randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { digest, randomProof } from "../src/identity/security.js";
import { InstitutionAccess } from "../src/institutions/institution-access.service.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";
import { connectAsMigrator, expectRefused, inRollback } from "./support/db.js";

const origin = "http://localhost:3100";
type Json = Record<string, unknown>;
type Chapter = { id: string; topicId: string };
type Place = {
  categoryId: string;
  versionId: string;
  offerings: { id: string; chapters: Chapter[] }[];
};
type Spec = {
  chapter?: Chapter;
  offeringId?: string;
  format?: string;
  difficulty?: string;
  language?: string;
  structures?: string[];
  passage?: { id: string; order: number };
  pyqKeys?: string[];
  sourceKinds?: string[];
};
type Question = {
  revisionId: string;
  itemId: string;
  offeringId: string;
  format: string;
  difficulty: string;
  passageId: string | null;
  generationId: string;
  content: Json | null;
};
type Shortage = {
  reason: string;
  requested: number;
  available: number;
  inPassages: number;
  blocked: number;
  inPaper: number;
  places: { section: number; rule: number; difficulty: string | null; count: number }[];
};
type Outcome = {
  id: string;
  state: string;
  repeated: number;
  sections: { section: number; questions: Question[] }[];
  shortages: Shortage[];
};
type Detail = {
  id: string;
  edit: number;
  method: string;
  sections: { rules: Json[] | null; questions: Question[] }[];
};
const tag = () => randomUUID().slice(0, 8);
// The assertions that follow check each response; the type only names what they read.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters
const body = <T>(response: { body: unknown }) => response.body as T;
const drawn = (o: Outcome) => o.sections.flatMap((s) => s.questions);
const ids = (list: { revisionId: string }[]) => list.map((q) => q.revisionId);

const many = (n: number, spec: Spec = {}) => Array.from({ length: n }, () => spec);
const section = (rules: Json[] = [], pins: string[] = [], more: Json = {}) => ({
  questions: pins,
  rules,
  ...more,
});
const request6b = (at: Place, sections: Json[], more: Json = {}) => ({
  requestKey: randomUUID(),
  categoryId: at.categoryId,
  versionId: at.versionId,
  subjects: [],
  sections,
  ...more,
});
const paper = (at: Place, sections: { questions: Json[]; rules?: Json[] }[], more: Json = {}) => ({
  categoryId: at.categoryId,
  versionId: at.versionId,
  title: "Drawn",
  subtitle: "",
  instructions: "",
  subjects: [],
  expectedEdit: 0,
  sections: sections.map((s, i) => ({
    title: "S" + i,
    instructions: "",
    marks: 100,
    negative: 0,
    ...s,
  })),
  ...more,
});
const pin = (q: Question): Json => ({ revisionId: q.revisionId, generationId: q.generationId });
const passages = (count: number) => ({ count, structures: ["PASSAGE"] });
const hardOnly = (count: number) => ({ count, difficulty: { EASY: 0, MEDIUM: 0, HARD: count } });
const text = (value: string) => ({
  v: 1,
  blocks: [{ kind: "paragraph", children: [{ kind: "text", text: value }] }],
});

describe("Random question selection", () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let ownerId: string;
  let owner: string;

  function api(method: "get" | "post" | "put", path: string, cookie?: string, payload?: Json) {
    let call = request(app.getHttpServer())[method]("/api/v1/" + path);
    if (cookie) call = call.set("Cookie", cookie);
    if (method === "get") return call;
    return call
      .set("Origin", origin)
      .set("X-StudyVerse-Request", "1")
      .send(payload ?? {});
  }
  async function session(userId: string, administrative: boolean) {
    const proof = randomProof();
    await db.userSession.create({
      data: {
        userId,
        tokenHash: digest(proof),
        administrative,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    return "studyverse_session=" + proof;
  }
  async function account(role: "OWNER" | "INSTITUTION") {
    const email = `gen-${randomUUID()}@example.test`;
    const { id } = await db.user.create({
      data: {
        email,
        normalizedEmail: email,
        displayName: "Fixture " + tag(),
        emailVerifiedAt: new Date(),
        roles: { create: { role: { connect: { key: role } } } },
      },
    });
    return { id, email };
  }
  async function institution(categories: string[]) {
    const { id: userId, email } = await account("INSTITUTION");
    const { id } = await db.institution.create({
      data: {
        name: "Institution " + tag(),
        contactEmail: email,
        normalizedContactEmail: email,
        userId,
        createdById: ownerId,
        periods: {
          create: {
            startsAt: new Date(Date.now() - 86_400_000),
            endsAt: new Date(Date.now() + 86_400_000),
            createdById: ownerId,
          },
        },
        grants: { create: categories.map((categoryId) => ({ categoryId, grantedById: ownerId })) },
      },
    });
    return { id, userId, cookie: await session(userId, false) };
  }
  const cancel = (institutionId: string) =>
    db.institutionSubscription.updateMany({
      where: { institutionId, cancelledAt: null },
      data: { cancelledAt: new Date(), cancelledById: ownerId, cancellationReason: "Fixture" },
    });
  const revoke = (institutionId: string, categoryId: string) =>
    db.institutionCategoryGrant.updateMany({
      where: { institutionId, categoryId, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: ownerId },
    });

  const made = async (path: string, payload: Json) =>
    body<{ id: string }>(await api("post", "admin/taxonomy/" + path, owner, payload).expect(201))
      .id;
  /** A category with an active edition: two subjects of two chapters with one topic each. */
  async function place(): Promise<Place> {
    const t = tag();
    const categoryId = await made("categories", { name: "Exam " + t, slug: "exam-" + t });
    const programmeId = await made("programmes", { categoryId });
    const syllabus = await made("syllabi", {
      programmeId,
      academicYear: "2026-27",
      name: "Syllabus",
    });
    const versionId = await made(`syllabi/${syllabus}/versions`, {});
    const offerings = [];
    for (const name of ["Biology", "Physics"]) {
      const subjectId = await made("subjects", {
        name: name + t,
        slug: name.toLowerCase() + "-" + t,
      });
      const id = await made(`versions/${versionId}/offerings`, { subjectId });
      const chapters = [];
      for (const code of ["ch-1", "ch-2"]) {
        const chapter = await made(`offerings/${id}/chapters`, { code, name: code });
        const topicId = await made(`chapters/${chapter}/topics`, { code: "t-1", name: "Topic" });
        chapters.push({ id: chapter, topicId });
      }
      offerings.push({ id, chapters });
    }
    await api("post", `admin/taxonomy/versions/${versionId}/activate`, owner, {
      expectedEdit: 0,
    }).expect(200);
    return { categoryId, versionId, offerings };
  }

  /** Published questions, created through the database's own publication transitions. */
  async function questions(at: Place, specs: Spec[]) {
    const now = new Date();
    const rows = specs.map((s) => ({
      id: randomUUID(),
      itemId: randomUUID(),
      offeringId: s.offeringId ?? at.offerings[0].id,
      chapter: s.chapter ?? at.offerings[0].chapters[0],
      format: s.format ?? "DESCRIPTIVE",
      difficulty: s.difficulty ?? "EASY",
      language: s.language ?? "en",
      structures: s.structures ?? [],
      passage: s.passage,
      pyqKeys: s.pyqKeys ?? [],
      sourceKinds: s.sourceKinds ?? [],
    }));
    const revisions = { id: { in: rows.map((r) => r.id) } };
    await db.$transaction(async (tx) => {
      await tx.questionBankItem.createMany({
        data: rows.map((r) => ({
          id: r.itemId,
          cohort: "PHOTON",
          categoryId: at.categoryId,
          createdById: ownerId,
        })),
      });
      await tx.questionRevision.createMany({
        data: rows.map((r) => ({
          id: r.id,
          itemId: r.itemId,
          number: 1,
          categoryId: at.categoryId,
          syllabusVersionId: at.versionId,
          offeringId: r.offeringId,
          chapterId: r.chapter.id,
          topicId: r.chapter.topicId,
          format: r.format,
          difficulty: r.difficulty,
          language: r.language,
          structures: r.structures,
          passageId: r.passage?.id,
          passageOrder: r.passage?.order,
          body: {
            v: 1,
            blocks: [{ kind: "paragraph", children: [{ kind: "text", text: "Explain " + r.id }] }],
          },
          searchText: "Explain " + r.id,
          authorId: ownerId,
          editorId: ownerId,
        })),
      });
      await tx.questionSecret.createMany({
        data: rows.map((r) => ({
          revisionId: r.id,
          solution: {
            v: 1,
            blocks: [{ kind: "paragraph", children: [{ kind: "text", text: "SECRET-SOLUTION" }] }],
          },
        })),
      });
      await tx.questionRevision.updateMany({
        where: revisions,
        data: { state: "IN_REVIEW", digest: "a".repeat(64), submittedAt: now },
      });
      await tx.questionRevision.updateMany({
        where: revisions,
        data: { state: "APPROVED", approvedById: ownerId, approvedAt: now },
      });
      await tx.questionRevision.updateMany({
        where: revisions,
        data: { state: "PUBLISHED", publishedById: ownerId, publishedAt: now },
      });
      await tx.$executeRaw`UPDATE question_bank_items i SET current_revision_id = r.id, head_revision_id = r.id
        FROM question_revisions r WHERE r.item_id = i.id AND r.id = ANY(${revisions.id.in}::uuid[])`;
      await tx.questionSearch.createMany({
        data: rows.map((r) => ({
          itemId: r.itemId,
          revisionId: r.id,
          categoryId: at.categoryId,
          syllabusVersionId: at.versionId,
          offeringId: r.offeringId,
          chapterId: r.chapter.id,
          topicId: r.chapter.topicId,
          format: r.format,
          structures: r.structures,
          difficulty: r.difficulty,
          language: r.language,
          pyqKeys: r.pyqKeys,
          sourceKinds: r.sourceKinds,
          passageId: r.passage?.id,
          searchText: "Explain",
          sampleKey: randomInt(0, 2_147_483_647),
          publishedAt: now,
        })),
      });
    });
    return rows.map((r) => ({ revisionId: r.id, itemId: r.itemId }));
  }
  const passage = async (at: Place, familyId = randomUUID(), number = 1) =>
    (
      await db.questionPassage.create({
        data: {
          familyId,
          number,
          categoryId: at.categoryId,
          title: "Passage",
          body: { v: 1, blocks: [] },
          createdById: ownerId,
        },
      })
    ).id;
  const shared = async (at: Place, specs: Spec[]) => {
    const id = await passage(at);
    return questions(
      at,
      specs.map((s, i) => ({ ...s, passage: { id, order: i + 1 } })),
    );
  };

  const draw = (cookie: string, payload: Json) =>
    api("post", "institution/papers/draws", cookie, payload);
  const outcome = async (cookie: string, payload: Json) =>
    body<Outcome>(await draw(cookie, payload).expect(200));

  const qb = (path: string, payload: Json) =>
    api("post", "admin/question-bank/" + path, owner, payload);

  beforeAll(async () => {
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "c".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
    });
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
    db = app.get(PrismaService);
    ownerId = (await account("OWNER")).id;
    owner = await session(ownerId, true);
  });
  beforeEach(async () => {
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    // Other suites bootstrap the first Owner in this disposable database.
    if (ownerId) await db.userRole.deleteMany({ where: { userId: ownerId } });
    await app?.close();
  });

  it("applies every academic filter, and counts what each rule can choose from", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const [biology, physics] = at.offerings;
    const pools: Record<string, { rule: Json; own: { revisionId: string }[] }> = {
      topic: {
        rule: {
          offeringId: physics.id,
          chapterIds: [physics.chapters[0].id],
          topicIds: [physics.chapters[0].topicId],
        },
        own: await questions(at, many(3, { offeringId: physics.id, chapter: physics.chapters[0] })),
      },
      chapter: {
        rule: { chapterIds: [physics.chapters[1].id] },
        own: await questions(at, many(3, { offeringId: physics.id, chapter: physics.chapters[1] })),
      },
      format: {
        rule: { formats: ["NUMERICAL", "BLANK"] },
        own: await questions(at, [
          { format: "NUMERICAL" },
          { format: "BLANK" },
          { format: "BLANK" },
        ]),
      },
      structure: {
        rule: { structures: ["GRAPH"] },
        own: await questions(at, many(3, { structures: ["DIAGRAM", "GRAPH"] })),
      },
      language: { rule: { language: "kn" }, own: await questions(at, many(3, { language: "kn" })) },
      source: {
        rule: { sources: ["TEXTBOOK", "REFERENCE"] },
        own: await questions(at, [
          { sourceKinds: ["TEXTBOOK"] },
          { sourceKinds: ["OTHER", "REFERENCE"] },
          { sourceKinds: ["TEXTBOOK"] },
        ]),
      },
      exam: {
        rule: { pyq: true, pyqExam: "NEET", pyqYear: 2023 },
        own: await questions(
          at,
          many(3, { sourceKinds: ["PYQ"], pyqKeys: ["exam:NEET", "pair:NEET|2023", "year:2023"] }),
        ),
      },
    };
    // Near misses: the same subject and chapter as the rest of the pool.
    await questions(at, [
      ...many(4, { chapter: biology.chapters[1] }),
      ...many(2, { pyqKeys: ["exam:NEET", "pair:NEET|2022", "year:2022"], sourceKinds: ["PYQ"] }),
      ...many(2, { pyqKeys: ["exam:JEE", "pair:JEE|2023", "year:2023"], sourceKinds: ["PYQ"] }),
    ]);
    const sections = Object.values(pools).map((p) => section([{ count: 3, ...p.rule }]));
    const counts = body<{ items: { section: number; available: number; language: Json }[] }>(
      await api("post", "institution/papers/draws/availability", a.cookie, {
        categoryId: at.categoryId,
        versionId: at.versionId,
        subjects: [],
        sections,
      }).expect(200),
    );
    expect(counts.items.map((i) => i.available)).toEqual(sections.map(() => 3));
    expect(counts.items[4].language).toEqual({ kn: 3 });
    const response = await draw(a.cookie, request6b(at, sections)).expect(200);
    const result = body<Outcome>(response);
    expect(result.state).toBe("SELECTED");
    for (const [i, { own }] of Object.values(pools).entries())
      expect(ids(result.sections[i].questions).toSorted()).toEqual(ids(own).toSorted());
    expect(JSON.stringify(response.body)).not.toMatch(/SECRET|"answer"|"solution"|NEET|"seed"/);
    expect(result.sections[0].questions[0].content).toMatchObject({ format: "DESCRIPTIVE" });
    // The section's own subject and format, and the paper's subjects, limit every rule.
    const limited = await outcome(
      a.cookie,
      request6b(at, [
        section([{ count: 3 }], [], { offeringId: physics.id }),
        section([{ count: 1 }], [], { format: "NUMERICAL" }),
      ]),
    );
    expect(limited.sections[0].questions.every((q) => q.offeringId === physics.id)).toBe(true);
    expect(limited.sections[1].questions[0].format).toBe("NUMERICAL");
    expect(
      await outcome(a.cookie, request6b(at, [section([{ count: 7 }])], { subjects: [physics.id] })),
    ).toMatchObject({ state: "INFEASIBLE", shortages: [{ requested: 7, available: 6 }] });
  });

  it("draws exact difficulty numbers beside manual choices, saves them, and redraws the rest", async () => {
    const rule = { count: 10, difficulty: { EASY: 5, MEDIUM: 3, HARD: 2 } };
    const at = await place();
    const a = await institution([at.categoryId]);
    const pool = [
      ...(await questions(at, many(12))),
      ...(await questions(at, many(12, { difficulty: "MEDIUM" }))),
      ...(await questions(at, many(12, { difficulty: "HARD" }))),
    ];
    const manual = [pool[0], pool[12]];
    const sections = [
      section([rule], [manual[0].revisionId]),
      section([rule], [manual[1].revisionId]),
    ];
    const first = await outcome(a.cookie, request6b(at, sections));
    const all = [...manual, ...drawn(first)];
    expect(new Set(all.map((q) => q.itemId)).size).toBe(22);
    for (const s of first.sections)
      expect(
        ["EASY", "MEDIUM", "HARD"].map((d) => s.questions.filter((q) => q.difficulty === d).length),
      ).toEqual([5, 3, 2]);

    const draft = paper(at, [
      {
        questions: [{ revisionId: manual[0].revisionId }, ...first.sections[0].questions.map(pin)],
        rules: [rule],
      },
      {
        questions: [{ revisionId: manual[1].revisionId }, ...first.sections[1].questions.map(pin)],
        rules: [rule],
      },
    ]);
    const saved = body<{ id: string }>(
      await api("post", "institution/papers", a.cookie, draft).expect(201),
    );
    const path = "institution/papers/" + saved.id;
    const read = async () => body<Detail>(await api("get", path, a.cookie).expect(200));
    const detail = await read();
    expect(detail).toMatchObject({ method: "MIXED", edit: 1 });
    expect(detail.sections[0].rules).toEqual([
      {
        ...rule,
        offeringId: null,
        chapterIds: [],
        topicIds: [],
        formats: [],
        structures: [],
        language: null,
        sources: [],
        pyq: null,
        pyqExam: null,
        pyqYear: null,
      },
    ]);
    expect(detail.sections[0].questions.map((q) => q.generationId)).toEqual([
      null,
      ...Array(10).fill(first.id),
    ]);

    // Section 1 again: nothing of section 2 or of the manual choices may come back, and
    // the questions just replaced return only where the pool leaves nothing else.
    const again = await outcome(
      a.cookie,
      request6b(at, [sections[0], section([], ids(detail.sections[1].questions))], {
        avoid: first.sections[0].questions.map((q) => q.itemId),
      }),
    );
    const others = new Set([
      manual[0].itemId,
      ...detail.sections[1].questions.map((q) => q.itemId),
    ]);
    expect(drawn(again)).toHaveLength(10);
    expect(drawn(again).some((q) => others.has(q.itemId))).toBe(false);
    // 12 easy: 1 manual, 5 elsewhere, 5 avoided, so 4 must repeat. Medium: 12-1-3-3 = 5. Hard: 12-2-2 = 8.
    expect(again.repeated).toBe(4);

    const drawnOnly = paper(at, [{ questions: drawn(again).map(pin), rules: [rule] }], {
      expectedEdit: 1,
    });
    await api("put", path, a.cookie, drawnOnly).expect(200);
    expect(await read()).toMatchObject({ method: "RANDOM", edit: 2 });
    await api(
      "put",
      path,
      a.cookie,
      paper(at, [{ questions: ids(drawn(again)).map((revisionId) => ({ revisionId })) }], {
        expectedEdit: 2,
      }),
    ).expect(200);
    const manualAgain = await read();
    expect(manualAgain).toMatchObject({ method: "MANUAL", edit: 3 });
    expect(manualAgain.sections[0].rules).toBeNull();
    const list = body<{ items: { method: string }[] }>(
      await api("get", "institution/papers", a.cookie).expect(200),
    );
    expect(list.items[0].method).toBe("MANUAL");
  });

  it("explains shortages, together where sections compete, and changes nothing", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const own = await questions(at, many(4, { difficulty: "HARD" }));
    await shared(at, [{ difficulty: "HARD" }, { difficulty: "EASY" }]);
    const place0 = { section: 0, rule: 0, difficulty: "HARD" };
    // One of the four is already in the paper, and one more shares its passage with an easy question.
    expect(
      await outcome(a.cookie, request6b(at, [section([hardOnly(5)], [own[0].revisionId])])),
    ).toEqual({
      id: expect.any(String),
      state: "INFEASIBLE",
      repeated: 0,
      sections: [],
      shortages: [
        {
          reason: "SUPPLY",
          places: [{ ...place0, count: 5 }],
          requested: 5,
          available: 3,
          inPassages: 0,
          blocked: 1,
          inPaper: 1,
        },
      ],
    });
    // Each section alone could be filled; both together cannot.
    expect(
      await outcome(a.cookie, request6b(at, [section([hardOnly(3)]), section([hardOnly(3)])])),
    ).toMatchObject({
      state: "INFEASIBLE",
      shortages: [
        {
          reason: "SHARED",
          places: [
            { ...place0, count: 3 },
            { ...place0, section: 1, count: 3 },
          ],
          requested: 6,
          available: 4,
        },
      ],
    });
    expect(
      (await outcome(a.cookie, request6b(at, [section([hardOnly(2)]), section([hardOnly(2)])])))
        .state,
    ).toBe("SELECTED");
    expect(await db.examPaper.count({ where: { institutionId: a.id } })).toBe(0);
  });

  it("draws shared passages whole and in order, and never beside one already used", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const three = await shared(at, many(3, { structures: ["PASSAGE"] }));
    const four = await shared(at, many(4, { structures: ["PASSAGE"] }));
    const result = await outcome(a.cookie, request6b(at, [section([passages(7)])]));
    const order = ids(drawn(result));
    expect([
      [...ids(three), ...ids(four)],
      [...ids(four), ...ids(three)],
    ]).toContainEqual(order);
    expect(await outcome(a.cookie, request6b(at, [section([passages(5)])]))).toMatchObject({
      state: "INFEASIBLE",
      shortages: [{ reason: "PASSAGES", requested: 5, available: 7, inPassages: 7 }],
    });
    // A hand-picked question of a passage rules out the rest of that passage.
    expect(
      ids(
        drawn(
          await outcome(a.cookie, request6b(at, [section([passages(4)], [three[0].revisionId])])),
        ),
      ),
    ).toEqual(ids(four));
    expect(
      await outcome(
        a.cookie,
        request6b(at, [section([passages(3)], [four[0].revisionId]), section([passages(3)])]),
      ),
    ).toMatchObject({
      state: "INFEASIBLE",
      shortages: [{ requested: 6, available: 3, inPaper: 4 }],
    });
    await api(
      "post",
      "institution/papers",
      a.cookie,
      paper(at, [{ questions: drawn(result).map(pin) }]),
    ).expect(201);
  });

  it("replaces one question by its rule or its own attributes, and a passage as a whole", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const chapter = at.offerings[0].chapters[1];
    const hard = await questions(at, many(2, { chapter, difficulty: "HARD", language: "hi" }));
    await questions(at, many(6, { chapter }));
    await questions(at, many(6, { difficulty: "HARD" }));
    const rule = {
      count: 1,
      chapterIds: [chapter.id],
      difficulty: { EASY: 0, MEDIUM: 0, HARD: 1 },
    };
    const [first] = drawn(await outcome(a.cookie, request6b(at, [section([rule])])));
    const replace = (pins: string[], targets: Json[]) =>
      request6b(at, [section([], pins)], { replace: { section: 0, questions: targets } });
    // By the rule: the only other hard question of the chapter.
    const other = hard.find((q) => q.itemId !== first.itemId)!;
    const swapped = await outcome(a.cookie, replace([first.revisionId], [pin(first)]));
    expect(ids(drawn(swapped))).toEqual([other.revisionId]);
    // Its replacement still knows the rule. With both hard questions placed, there is none left.
    const [second] = drawn(swapped);
    expect(
      await outcome(a.cookie, replace([first.revisionId, second.revisionId], [pin(second)])),
    ).toMatchObject({
      state: "INFEASIBLE",
      shortages: [{ requested: 1, available: 0, inPaper: 2 }],
    });
    // Picked by hand: the same chapter, format, difficulty and language.
    expect(
      ids(
        drawn(
          await outcome(
            a.cookie,
            replace([second.revisionId], [{ revisionId: second.revisionId }]),
          ),
        ),
      ),
    ).toEqual([first.revisionId]);

    const one = await shared(at, many(3, { format: "NUMERICAL" }));
    const two = await shared(at, many(3, { format: "NUMERICAL" }));
    const pins = ids(one);
    await draw(a.cookie, replace(pins, [{ revisionId: pins[0] }])).expect(400);
    const group = await outcome(
      a.cookie,
      replace(
        pins,
        pins.map((revisionId) => ({ revisionId })),
      ),
    );
    expect(ids(drawn(group))).toEqual(ids(two));
    // Only questions of the named section, and only once each.
    await draw(a.cookie, replace(pins, [{ revisionId: two[0].revisionId }])).expect(400);
    await draw(
      a.cookie,
      request6b(at, [section([], pins)], {
        replace: { section: 3, questions: [{ revisionId: pins[0] }] },
      }),
    ).expect(400);
  });

  it("never offers another revision of a question already in the paper", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const [q, other] = await questions(at, many(2));
    // Publish a successor of the first question, as the publication workflow does.
    const successor = randomUUID();
    const now = new Date();
    await db.$transaction(async (tx) => {
      const { id: _id, ...row } = await tx.questionRevision.findUniqueOrThrow({
        where: { id: q.revisionId },
      });
      await tx.questionRevision.create({
        data: {
          ...row,
          body: { v: 1, blocks: [] },
          id: successor,
          number: 2,
          state: "DRAFT",
          digest: null,
          submittedAt: null,
          approvedAt: null,
          approvedById: null,
          publishedAt: null,
          publishedById: null,
          basedOnId: q.revisionId,
        },
      });
      await tx.questionRevision.update({
        where: { id: successor },
        data: { state: "IN_REVIEW", digest: "b".repeat(64), submittedAt: now },
      });
      await tx.questionRevision.update({
        where: { id: successor },
        data: { state: "APPROVED", approvedById: ownerId, approvedAt: now },
      });
      await tx.questionRevision.update({
        where: { id: q.revisionId },
        data: { state: "SUPERSEDED" },
      });
      await tx.questionRevision.update({
        where: { id: successor },
        data: { state: "PUBLISHED", publishedById: ownerId, publishedAt: now },
      });
      await tx.questionBankItem.update({
        where: { id: q.itemId },
        data: { currentRevisionId: successor, headRevisionId: successor },
      });
      await tx.questionSearch.update({
        where: { itemId: q.itemId },
        data: { revisionId: successor },
      });
    });
    const kept = section([], [q.revisionId]);
    expect(
      ids(drawn(await outcome(a.cookie, request6b(at, [kept, section([{ count: 1 }])])))),
    ).toEqual([other.revisionId]);
    expect(await outcome(a.cookie, request6b(at, [kept, section([{ count: 2 }])]))).toMatchObject({
      state: "INFEASIBLE",
      shortages: [{ requested: 2, available: 1, inPaper: 1 }],
    });
    expect(
      ids(drawn(await outcome(a.cookie, request6b(at, [section([{ count: 2 }])])))).toSorted(),
    ).toEqual([successor, other.revisionId].toSorted());
  });

  it("returns the same selection for a repeated request, even after the bank changed", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const b = await institution([at.categoryId]);
    await questions(at, many(30));
    const payload = request6b(at, [section([{ count: 5 }])]);
    const both = await Promise.all([outcome(a.cookie, payload), outcome(a.cookie, payload)]);
    expect(both[1]).toEqual(both[0]);
    expect(await db.paperGeneration.count({ where: { institutionId: a.id } })).toBe(1);
    await draw(a.cookie, { ...payload, sections: [section([{ count: 6 }])] })
      .expect(409)
      .expect((r) => expect(body<{ code: string }>(r).code).toBe("request_reused"));
    // Keys belong to one institution: another's key says nothing about it.
    expect((await outcome(b.cookie, payload)).id).not.toBe(both[0].id);
    const [gone] = drawn(both[0]);
    await db.$transaction([
      db.questionSearch.delete({ where: { itemId: gone.itemId } }),
      db.questionBankItem.update({
        where: { id: gone.itemId },
        data: { isArchived: true, archivedAt: new Date() },
      }),
    ]);
    const replay = await outcome(a.cookie, payload);
    expect(ids(drawn(replay))).toEqual(ids(drawn(both[0])));
    expect(drawn(replay)[0]).toMatchObject({
      content: null,
      excerpt: "Question no longer eligible",
    });
    // Saving it would add a withdrawn question, so the save refuses.
    await api(
      "post",
      "institution/papers",
      a.cookie,
      paper(at, [{ questions: drawn(replay).map(pin) }]),
    ).expect(400);
    const evidence = await db.paperGeneration.findFirstOrThrow({ where: { institutionId: a.id } });
    expect(evidence).toMatchObject({
      algorithm: "matching-1",
      state: "SELECTED",
      createdById: a.userId,
      revisionIds: ids(drawn(replay)),
    });
    expect(evidence.seed).toMatch(/^[0-9a-f]{32}$/);
  });

  it("draws again when a chosen question is withdrawn before the selection is recorded", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const pool = await questions(at, many(3));
    const access = app.get(InstitutionAccess);
    const write = access.write.bind(access);
    const spy = vi.spyOn(access, "write").mockImplementationOnce(async (req, work) => {
      // Two of three are chosen; withdrawing two always reaches a chosen one.
      const items = [pool[0].itemId, pool[1].itemId];
      await db.questionSearch.deleteMany({ where: { itemId: { in: items.slice(0, 1) } } });
      await db.questionSearch.deleteMany({ where: { itemId: { in: items.slice(1) } } });
      return write(req, work);
    });
    expect(await outcome(a.cookie, request6b(at, [section([{ count: 2 }])]))).toMatchObject({
      state: "INFEASIBLE",
      shortages: [{ requested: 2, available: 1 }],
    });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await db.paperGeneration.count({ where: { institutionId: a.id } })).toBe(1);
  });

  it("checks access again when recording: a licence or subscription ended meanwhile wins", async () => {
    const at = await place();
    await questions(at, many(5));
    const access = app.get(InstitutionAccess);
    const write = access.write.bind(access);
    for (const [end, status] of [
      [(id: string) => cancel(id), 403],
      [(id: string) => revoke(id, at.categoryId), 404],
      [
        (id: string) =>
          db.institution.update({
            where: { id },
            data: { status: "SUSPENDED", suspendedAt: new Date() },
          }),
        403,
      ],
    ] as const) {
      const a = await institution([at.categoryId]);
      vi.spyOn(access, "write").mockImplementationOnce(async (req, work) => {
        await end(a.id);
        return write(req, work);
      });
      await draw(a.cookie, request6b(at, [section([{ count: 2 }])])).expect(status);
      expect(await db.paperGeneration.count({ where: { institutionId: a.id } })).toBe(0);
    }
  });

  it("serves only licensed, subscribed institutions, and only their own selections", async () => {
    const at = await place();
    const foreign = await place();
    const a = await institution([at.categoryId]);
    const b = await institution([at.categoryId]);
    await questions(at, many(6));
    const [outside] = await questions(foreign, many(3));
    const payload = request6b(at, [section([{ count: 2 }])]);
    const { requestKey: _key, ...count } = payload;
    for (const [path, sent] of [
      ["institution/papers/draws", payload],
      ["institution/papers/draws/availability", count],
    ] as const) {
      await api("post", path, undefined, sent).expect(401);
      await api("post", path, owner, sent).expect(403);
      await request(app.getHttpServer())
        .post("/api/v1/" + path)
        .set("Cookie", a.cookie)
        .send(sent)
        .expect(403);
      await api("post", path, a.cookie, {
        ...sent,
        categoryId: foreign.categoryId,
        versionId: foreign.versionId,
      }).expect(404);
      // A foreign edition, subject, chapter or question under a licensed category.
      await api("post", path, a.cookie, { ...sent, versionId: foreign.versionId }).expect(400);
      await api("post", path, a.cookie, { ...sent, subjects: [foreign.offerings[0].id] }).expect(
        400,
      );
      await api("post", path, a.cookie, {
        ...sent,
        sections: [section([{ count: 1, chapterIds: [foreign.offerings[0].chapters[0].id] }])],
      }).expect(400);
      await api("post", path, a.cookie, {
        ...sent,
        sections: [section([{ count: 1 }], [outside.revisionId])],
      }).expect(400);
      await api("post", path, a.cookie, { ...sent, institutionId: b.id }).expect(400);
    }
    const mine = await outcome(a.cookie, payload);
    const theirs = paper(at, [{ questions: drawn(mine).map(pin) }]);
    await api("post", "institution/papers", b.cookie, theirs).expect(400);
    await api("post", "institution/papers", a.cookie, theirs).expect(201);
    // A selection vouches only for the questions it chose.
    const left = await db.questionSearch.findFirstOrThrow({
      where: { categoryId: at.categoryId, revisionId: { notIn: ids(drawn(mine)) } },
    });
    await api(
      "post",
      "institution/papers",
      a.cookie,
      paper(at, [{ questions: [{ revisionId: left.revisionId, generationId: mine.id }] }]),
    ).expect(400);
    // Another institution's selection does not explain a replacement; the question itself does.
    const [q] = drawn(mine);
    const replaced = await outcome(
      b.cookie,
      request6b(at, [section([], [q.revisionId])], {
        replace: { section: 0, questions: [pin(q)] },
      }),
    );
    const evidence = await db.paperGeneration.findUniqueOrThrow({ where: { id: replaced.id } });
    expect(evidence.criteria).toMatchObject({
      rules: [{ chapterIds: [at.offerings[0].chapters[0].id], language: "en" }],
    });

    await cancel(a.id);
    await draw(a.cookie, payload).expect(403);
    await api("post", "institution/papers/draws/availability", a.cookie, count).expect(403);
    await revoke(b.id, at.categoryId);
    await draw(b.cookie, payload).expect(404);
  });

  it("refuses rules that do not add up, too many questions and retired editions", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const pool = await questions(at, many(300));
    const kept = section([], ids(pool.slice(0, 299)));
    expect(
      drawn(await outcome(a.cookie, request6b(at, [kept, section([{ count: 1 }])]))),
    ).toHaveLength(1);
    await draw(a.cookie, request6b(at, [kept, section([{ count: 2 }])])).expect(400);
    const started = performance.now();
    expect(
      new Set(ids(drawn(await outcome(a.cookie, request6b(at, [section([{ count: 300 }])]))))).size,
    ).toBe(300);
    console.info("300 of 300 questions drawn over HTTP", {
      ms: Math.round(performance.now() - started),
    });
    for (const sections of [
      [section([{ count: 301 }])],
      [section([{ count: 0 }])],
      [section([{ count: 3, difficulty: { EASY: 1, MEDIUM: 1, HARD: 0 } }])],
      [section([{ count: 1, formats: ["ESSAY"] }])],
      [section([{ count: 1, unknown: true }])],
      [section()],
      [],
      Array.from({ length: 4 }, () => section(Array.from({ length: 16 }, () => ({ count: 1 })))),
      [section([], [pool[0].revisionId]), section([{ count: 1 }], [pool[0].revisionId])],
    ])
      await draw(a.cookie, request6b(at, sections)).expect(400);
    await api(
      "post",
      "institution/papers",
      a.cookie,
      paper(at, [
        { questions: [], rules: [{ count: 3, difficulty: { EASY: 1, MEDIUM: 1, HARD: 0 } }] },
      ]),
    ).expect(400);
    await db.syllabusVersion.update({
      where: { id: at.versionId },
      data: { state: "RETIRED", retiredAt: new Date() },
    });
    await draw(a.cookie, request6b(at, [section([{ count: 1 }])])).expect(400);
  });

  it("projects a published question's passage and kinds of source, but not the reference", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const [offering] = at.offerings;
    const passageId = body<{ id: string }>(
      await qb("passages", {
        categoryId: at.categoryId,
        title: "Case",
        body: text("A case."),
      }).expect(201),
    ).id;
    let q = body<{ head: { id: string; edit: number } }>(
      await qb("questions", {
        categoryId: at.categoryId,
        versionId: at.versionId,
        offeringId: offering.id,
        chapterId: offering.chapters[0].id,
        format: "DESCRIPTIVE",
        structures: ["CASE_STUDY"],
        difficulty: "EASY",
        language: "en",
        body: text("Explain."),
        options: [],
        passageId,
        passageOrder: 1,
        sources: [{ kind: "TEXTBOOK", reference: "PRIVATE-REFERENCE" }],
        solution: text("SECRET-SOLUTION"),
        answer: { v: 1, kind: "descriptive" },
      }).expect(201),
    );
    for (const [step, more] of [
      ["submit", {}],
      ["approve", { acknowledgeSelfReview: true }],
      ["publish", {}],
    ] as const)
      q = body(
        await qb(`revisions/${q.head.id}/${step}`, { expectedEdit: q.head.edit, ...more }).expect(
          200,
        ),
      );
    expect(
      await db.questionSearch.findUnique({
        where: { revisionId: q.head.id },
        select: { passageId: true, sourceKinds: true },
      }),
    ).toEqual({ passageId, sourceKinds: ["TEXTBOOK"] });
    const response = await draw(
      a.cookie,
      request6b(at, [section([{ count: 1, sources: ["TEXTBOOK"] }])]),
    ).expect(200);
    expect(ids(drawn(body<Outcome>(response)))).toEqual([q.head.id]);
    expect(JSON.stringify(response.body)).not.toMatch(/PRIVATE-REFERENCE|SECRET-SOLUTION|TEXTBOOK/);
  });

  it("keeps selections unchanged and tied to their papers, and removes only unused old ones", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    const b = await institution([at.categoryId]);
    await questions(at, many(8));
    const used = await outcome(a.cookie, request6b(at, [section([{ count: 2 }])]));
    const unused = await outcome(a.cookie, request6b(at, [section([{ count: 2 }])]));
    const saved = body<{ id: string }>(
      await api(
        "post",
        "institution/papers",
        a.cookie,
        paper(at, [{ questions: drawn(used).map(pin) }]),
      ).expect(201),
    );
    const other = body<{ id: string }>(
      await api("post", "institution/papers", b.cookie, paper(at, [{ questions: [] }])).expect(201),
    );
    await inRollback(async (client) => {
      await expectRefused(
        client,
        "UPDATE paper_generations SET seed = 'x' WHERE id = $1",
        /permission denied/,
        [used.id],
      );
      await expectRefused(
        client,
        "DELETE FROM paper_generations WHERE id = $1",
        /paper_placements_generation_id_fkey/,
        [used.id],
      );
      const [q] = drawn(used);
      const insert =
        "INSERT INTO paper_placements (paper_id, section_position, position, revision_id, item_id, generation_id) VALUES ($1, 0, 9, $2, $3, $4)";
      await expectRefused(client, insert, /does not match its random selection/, [
        other.id,
        q.revisionId,
        q.itemId,
        used.id,
      ]);
      await expectRefused(
        client,
        "UPDATE paper_placements SET generation_id = $2 WHERE paper_id = $1",
        /does not match its random selection/,
        [saved.id, unused.id],
      );
      await expectRefused(
        client,
        "UPDATE paper_sections SET rules = '{}' WHERE paper_id = $1",
        /paper_section_rules_check/,
        [saved.id],
      );
    });
    const migrator = await connectAsMigrator();
    try {
      await expect(
        migrator.query("UPDATE paper_generations SET seed = 'x' WHERE id = $1", [used.id]),
      ).rejects.toThrow(/immutable/);
      // Age both rows, which only the fixture's owner role can do.
      await migrator.query(
        "ALTER TABLE paper_generations DISABLE TRIGGER paper_generations_immutable",
      );
      await migrator.query(
        "UPDATE paper_generations SET created_at = now() - interval '31 days' WHERE institution_id = $1",
        [a.id],
      );
    } finally {
      await migrator.query(
        "ALTER TABLE paper_generations ENABLE TRIGGER paper_generations_immutable",
      );
      await migrator.end();
    }
    const latest = await outcome(a.cookie, request6b(at, [section([{ count: 1 }])]));
    const left = await db.paperGeneration.findMany({
      where: { institutionId: a.id },
      select: { id: true },
    });
    expect(left.map((g) => g.id).toSorted()).toEqual([used.id, latest.id].toSorted());
  });
});
