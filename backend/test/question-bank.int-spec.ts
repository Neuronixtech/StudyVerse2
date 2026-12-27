// Photon Exam Phase 5 central question bank over HTTP and PostgreSQL: authoring and
// validation, the review and publication workflow, immutable published revisions and
// their history, Owner and Staff permissions (DENY, self-review, recent sign-in),
// confidentiality of answers and solutions, institution browsing within licensed
// categories and active subscriptions, images, concurrency and database rules.
// Synthetic fixtures only; every name and address is unique to its test.
import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { AuthMail } from "../src/identity/mail.service.js";
import { digest, randomProof } from "../src/identity/security.js";
import { localDate } from "../src/institutions/institution.support.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import {
  connectAsApp,
  connectAsMigrator,
  expectRefused,
  inRollback,
  scalar,
} from "./support/db.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

const origin = "http://localhost:3100";
const password = "a long astronomy passphrase 57";
// A valid 1×1 PNG and a valid 1×1 GIF.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const GIF = "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
type Method = "get" | "post" | "patch" | "put" | "delete";
type Body = Record<string, unknown>;
type Place = {
  categoryId: string;
  versionId: string;
  offeringId: string;
  chapterId: string;
  topicId: string;
};
type Revision = {
  id: string;
  number: number;
  state: string;
  edit: number;
  hasSecret: boolean;
  options: { id: string }[];
};
type Detail = {
  id: string;
  edit: number;
  isArchived: boolean;
  currentRevisionId: string | null;
  head: Revision;
  current: Revision | null;
  revisions: { id: string; number: number; state: string }[];
  events: { action: string; reason: string | null; revisionNumber: number | null }[];
};
type Page = {
  items: { id: string }[];
  total: number;
  counts?: Record<string, Record<string, number>>;
};

const tag = () => randomUUID().slice(0, 8);
const address = () => `qb-${randomUUID()}@example.test`;
// The assertions that follow check each response; the type only names what they read.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters
const body = <T = Body>(response: { body: unknown }) => response.body as T;
const today = () => localDate(new Date());
const shift = (date: string, days: number) =>
  new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
const text = (value: string) => ({ kind: "text", text: value });
const para = (...children: Body[]) => ({ v: 1, blocks: [{ kind: "paragraph", children }] });
const doc = (value: string) => para(text(value));
const image = (assetId: string, alt = "A diagram") => ({ kind: "image", assetId, alt });
const paragraph = (...children: Body[]) => ({ kind: "paragraph", children });
/** A distinct valid PNG: the bytes after IEND make it a different asset. */
const variant = (label: string) =>
  Buffer.concat([Buffer.from(PNG, "base64"), Buffer.from(label)]).toString("base64");
const rich = (label: string, imageId?: string) => ({
  v: 1,
  blocks: [
    paragraph(
      text(label + " "),
      { kind: "math", latex: "\\frac{\\sqrt{x}}{2}" },
      { kind: "text", text: "2", marks: ["sup"] },
    ),
    ...(imageId ? [image(imageId, label + " figure")] : []),
  ],
});
const choices = (ids: string[], imageFor?: (i: number) => string) =>
  ids.map((id, i) => ({
    id,
    body: imageFor
      ? { v: 1, blocks: [image(imageFor(i), `Graph ${i + 1}`)] }
      : {
          v: 1,
          blocks: [paragraph(text(`Choice ${i + 1} `), { kind: "math", latex: `x_${i + 1}` })],
        },
  }));

describe("Central question bank", () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let mail: AuthMail;
  let mediaDir: string;
  let ownerId: string;
  let owner: string;
  let neet: Place;
  let jee: Place;
  const inbox = new Map<string, string>();

  function api(method: Method, path: string, cookie?: string, payload?: Body) {
    const agent = request(app.getHttpServer());
    let call = agent[method]("/api/v1/" + path);
    if (cookie) call = call.set("Cookie", cookie);
    if (method !== "get") call = call.set("Origin", origin).set("X-StudyVerse-Request", "1");
    return method === "get" ? call : call.send(payload ?? {});
  }
  const qb = (method: Method, path: string, payload?: Body, cookie = owner) =>
    api(method, "admin/question-bank/" + path, cookie, payload);
  const bank = (path: string, cookie: string) =>
    api("get", "institution/question-bank/" + path, cookie);

  async function session(userId: string, administrative = true) {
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
  /** Makes a session's sign-in older than the recent-authentication window. */
  const age = (cookie: string) =>
    db.userSession.update({
      where: { tokenHash: digest(cookie.split("=")[1] ?? "") },
      data: { authenticatedAt: new Date(Date.now() - 3600_000) },
    });
  async function user(role?: "OWNER" | "STAFF" | "LEARNER") {
    const email = address();
    const created = await db.user.create({
      data: {
        email,
        normalizedEmail: email,
        displayName: "Fixture " + tag(),
        emailVerifiedAt: new Date(),
        ...(role ? { roles: { create: { role: { connect: { key: role } } } } } : {}),
      },
    });
    return created.id;
  }
  /** Staff with explicit ALLOW and DENY overrides (roles carry no Photon permissions). */
  // Staff created here; afterAll removes their role so other suites' Staff lists stay short.
  const staffIds: string[] = [];
  async function staff(allow: string[], deny: string[] = []) {
    const id = await user("STAFF");
    staffIds.push(id);
    for (const [keys, effect] of [
      [allow, "ALLOW"],
      [deny, "DENY"],
    ] as const)
      for (const key of keys)
        await db.userPermission.create({
          data: { user: { connect: { id } }, permission: { connect: { key } }, effect },
        });
    return { id, cookie: await session(id) };
  }
  const taxonomy = (path: string, payload: Body) =>
    api("post", "admin/taxonomy/" + path, owner, payload);
  const created = async (path: string, payload: Body) =>
    body<{ id: string }>(await taxonomy(path, payload).expect(201)).id;
  /** An exam category with an ACTIVE syllabus edition: one subject, chapter and topic. */
  async function place(name: string, activate = true): Promise<Place> {
    const t = tag();
    const categoryId = await created("categories", {
      name: `${name} ${t}`,
      slug: `${name.toLowerCase()}-${t}`,
    });
    const subject = await created("subjects", { name: `Biology ${t}`, slug: `biology-${t}` });
    const programme = await created("programmes", { categoryId });
    const syllabus = await created("syllabi", {
      programmeId: programme,
      academicYear: "2026-27",
      name,
    });
    const versionId = await created(`syllabi/${syllabus}/versions`, {});
    const offeringId = await created(`versions/${versionId}/offerings`, { subjectId: subject });
    const chapterId = await created(`offerings/${offeringId}/chapters`, {
      code: "ch-1",
      name: "Cell",
    });
    const topicId = await created(`chapters/${chapterId}/topics`, {
      code: "t-1",
      name: "Organelles",
    });
    if (activate) await taxonomy(`versions/${versionId}/activate`, { expectedEdit: 0 }).expect(200);
    return { categoryId, versionId, offeringId, chapterId, topicId };
  }

  /** A complete single-correct MCQ; the first option is correct. */
  function mcq(at: Place, overrides: Body = {}) {
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    return {
      ...at,
      format: "SINGLE",
      structures: [],
      difficulty: "EASY",
      language: "en",
      body: doc("Which organelle is the powerhouse of the cell? " + tag()),
      options: ["Mitochondrion", "Ribosome", "Nucleus", "Golgi body"].map((label, i) => ({
        id: ids[i],
        body: doc(label),
      })),
      marks: "4",
      negativeMarks: "1",
      sources: [{ kind: "PYQ", examName: "NEET", examYear: 2023, examSession: "May" }],
      answer: { v: 1, kind: "single", optionId: ids[0] },
      solution: doc("SECRET-SOLUTION mitochondria make ATP."),
      ...overrides,
    };
  }
  /** A draft edit: the same content fields, without the (immutable) category. */
  function revise(at: Place, overrides: Body = {}) {
    const { categoryId: _category, ...rest } = mcq(at, overrides);
    return rest;
  }
  const create = async (payload: Body, cookie = owner) =>
    body<Detail>(await qb("post", "questions", payload, cookie).expect(201));
  const submit = async (q: Detail, cookie = owner) =>
    body<Detail>(
      await qb(
        "post",
        `revisions/${q.head.id}/submit`,
        { expectedEdit: q.head.edit },
        cookie,
      ).expect(200),
    );
  const approve = async (q: Detail, cookie = owner) =>
    body<Detail>(
      await qb(
        "post",
        `revisions/${q.head.id}/approve`,
        { expectedEdit: q.head.edit, acknowledgeSelfReview: true },
        cookie,
      ).expect(200),
    );
  const publish = async (q: Detail, cookie = owner) =>
    body<Detail>(
      await qb(
        "post",
        `revisions/${q.head.id}/publish`,
        { expectedEdit: q.head.edit },
        cookie,
      ).expect(200),
    );
  const published = async (payload: Body) =>
    publish(await approve(await submit(await create(payload))));
  const upload = (categoryId: string, data = PNG, mimeType = "image/png", cookie = owner) =>
    qb("post", "media", { categoryId, mimeType, data }, cookie);
  const uploadVariant = async (categoryId: string, label: string) =>
    body<{ id: string }>(await upload(categoryId, variant(label)).expect(201)).id;

  // ----- Institutions -----
  const admin = (method: Method, path: string, payload?: Body) =>
    api(method, "admin/institutions" + (path ? "/" + path : ""), owner, payload);
  async function institution(
    categories: string[],
    period: "active" | "expired" | "none" = "active",
  ) {
    const email = address();
    const made = body<{ id: string; edit: number }>(
      await admin("post", "", { name: "Institution " + tag(), contactEmail: email }).expect(201),
    );
    await admin("post", `${made.id}/invitation`).expect(200);
    // The background dispatcher may claim the message first; either way it reaches the spy.
    for (let i = 0; i < 50 && !inbox.has(email); i++) {
      await mail.drain();
      if (!inbox.has(email)) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await api("post", "auth/institution-invitations/accept", undefined, {
      token: inbox.get(email),
      newPassword: password,
    }).expect(204);
    if (categories.length)
      await admin("put", `${made.id}/categories`, {
        categoryIds: categories,
        expectedEdit: made.edit,
      }).expect(200);
    if (period === "active")
      await admin("post", `${made.id}/periods`, {
        startDate: shift(today(), -1),
        endDate: shift(today(), 30),
      }).expect(201);
    if (period === "expired")
      await db.institutionSubscription.create({
        data: {
          institutionId: made.id,
          startsAt: new Date(Date.now() - 10 * 86_400_000),
          endsAt: new Date(Date.now() - 86_400_000),
          createdById: ownerId,
        },
      });
    const response = await api("post", "auth/login", undefined, {
      email,
      password,
      audience: "institution",
    }).expect(200);
    const cookie = response.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
    return { id: made.id, cookie };
  }

  beforeAll(async () => {
    mediaDir = mkdtempSync(join(tmpdir(), "sv-media-"));
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "c".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
      MEDIA_STORAGE_DIR: mediaDir,
    });
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
    db = app.get(PrismaService);
    mail = app.get(AuthMail);
    ownerId = await user("OWNER");
    owner = await session(ownerId);
    neet = await place("NEET");
    jee = await place("JEE");
  });
  beforeEach(async () => {
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
    vi.spyOn(mail, "deliver").mockImplementation(async (to, _path, proof) => {
      inbox.set(to, proof);
    });
  });
  afterAll(async () => {
    // Other suites bootstrap the first Owner in this disposable database.
    if (ownerId) await db.userRole.deleteMany({ where: { userId: ownerId } });
    await db.userRole.deleteMany({ where: { userId: { in: staffIds } } });
    await app?.close();
    rmSync(mediaDir, { recursive: true, force: true });
  });

  describe("Institution paper drafts", () => {
    it("saves and reopens 300 published placements; a 301st, expiry or suspension leaves the saved edit intact", async () => {
      const at = await place("Boundary");
      const a = await institution([at.categoryId], "none");
      const pins = Array.from({ length: 301 }, () => ({
        itemId: randomUUID(),
        revisionId: randomUUID(),
      }));
      const now = new Date();
      // Bulk fixture creation follows the DB publication transitions and all constraints.
      const placement = {
        categoryId: at.categoryId,
        syllabusVersionId: at.versionId,
        offeringId: at.offeringId,
        chapterId: at.chapterId,
        format: "DESCRIPTIVE",
        difficulty: "EASY",
        language: "en",
      };
      await db.$transaction(async (tx) => {
        await tx.questionBankItem.createMany({
          data: pins.map((p) => ({
            id: p.itemId,
            cohort: "PHOTON",
            categoryId: at.categoryId,
            createdById: ownerId,
          })),
        });
        await tx.questionRevision.createMany({
          data: pins.map((p, n) => ({
            ...placement,
            id: p.revisionId,
            itemId: p.itemId,
            number: 1,
            body: {
              v: 1,
              blocks: [{ kind: "paragraph", children: [{ kind: "text", text: "Explain " + n }] }],
            },
            authorId: ownerId,
            editorId: ownerId,
          })),
        });
        const where = { categoryId: at.categoryId };
        await tx.questionRevision.updateMany({
          where,
          data: { state: "IN_REVIEW", digest: "a".repeat(64), submittedAt: now },
        });
        await tx.questionRevision.updateMany({
          where,
          data: { state: "APPROVED", approvedById: ownerId, approvedAt: now },
        });
        await tx.questionRevision.updateMany({
          where,
          data: { state: "PUBLISHED", publishedById: ownerId, publishedAt: now },
        });
        await tx.$executeRaw`UPDATE question_bank_items i SET current_revision_id=r.id,head_revision_id=r.id FROM question_revisions r WHERE r.item_id=i.id AND r.category_id=${at.categoryId}::uuid`;
        await tx.questionSearch.createMany({
          data: pins.map((p, n) => ({ ...placement, ...p, sampleKey: n, publishedAt: now })),
        });
      });
      const questions = pins.map(({ revisionId }) => ({ revisionId }));
      const section = {
        title: "A",
        instructions: "",
        marks: 125,
        negative: 0,
        questions: questions.slice(0, 150),
      };
      const draft = {
        categoryId: at.categoryId,
        versionId: at.versionId,
        subjects: [],
        title: "Boundary",
        subtitle: "",
        instructions: "",
        expectedEdit: 0,
        sections: [section, { ...section, title: "B", questions: questions.slice(150, 300) }],
      };
      const endsAt = new Date(Date.now() + 2000);
      await db.institutionSubscription.create({
        data: {
          institutionId: a.id,
          startsAt: new Date(Date.now() - 60000),
          endsAt,
          createdById: ownerId,
        },
      });
      const start = performance.now();
      const saved = body<{ id: string; edit: number; total: number }>(
        await api("post", "institution/papers", a.cookie, draft).expect(201),
      );
      const afterSave = performance.now();
      const path = "institution/papers/" + saved.id;
      const detail = await api("get", path, a.cookie).expect(200);
      const readMs = Math.round(performance.now() - afterSave);
      console.info("300-question HTTP fixture", {
        createMs: Math.round(afterSave - start),
        readMs,
        bytes: Buffer.byteLength(detail.text),
      });
      expect(saved.total).toBe(37500);
      expect(body(detail)).toMatchObject({ presented: 300, edit: 1 });
      await api("put", path, a.cookie, {
        ...draft,
        expectedEdit: 1,
        sections: [section, { ...section, questions: questions.slice(150) }],
      }).expect(400);
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, endsAt.getTime() - Date.now() + 20)),
      );
      await api("put", path, a.cookie, { ...draft, expectedEdit: 1 }).expect(403);
      await db.institutionSubscription.create({
        data: {
          institutionId: a.id,
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 86400000),
          createdById: ownerId,
        },
      });
      await admin("post", a.id + "/suspend", { reason: "Fixture suspension" }).expect(200);
      await api("get", path, a.cookie).expect(401);
      expect(
        await db.examPaper.findUnique({
          where: { id: saved.id },
          select: { edit: true, presented: true },
        }),
      ).toEqual({ edit: 1, presented: 300 });
    });

    it("pins published questions, rejects stale and out-of-scope writes atomically, and preserves an archived selection", async () => {
      const a = await institution([neet.categoryId]),
        b = await institution([neet.categoryId]);
      const q = await published(mcq(neet));
      const foreign = await published(mcq(jee));
      const root = "institution/papers";
      const section = {
        title: "Part A",
        instructions: "",
        marks: 125,
        negative: 0,
        questions: [{ revisionId: q.head.id }],
      };
      const draft = {
        categoryId: neet.categoryId,
        versionId: neet.versionId,
        title: "Midterm",
        instructions: "",
        subtitle: "",
        subjects: [neet.offeringId],
        expectedEdit: 0,
        sections: [section],
      };
      const result = body<{ id: string; edit: number; total: number }>(
        await api("post", root, a.cookie, draft).expect(201),
      );
      expect(result.total).toBe(125);
      const path = root + "/" + result.id;
      await api("get", path, b.cookie).expect(404);
      await api("get", path, owner).expect(403);
      const detail = await api("get", path, a.cookie).expect(200);
      expect(JSON.stringify(detail.body)).not.toMatch(/SECRET-SOLUTION|"answer"|"solution"/);
      const update = { ...draft, expectedEdit: 1 };
      for (const revisionId of [q.head.id, foreign.head.id]) {
        await api("put", path, a.cookie, {
          ...update,
          sections: [section, { ...section, questions: [{ revisionId }] }],
        }).expect(400);
      }
      await api("put", path, a.cookie, { ...update, sections: [{ ...section, marks: -1 }] }).expect(
        400,
      );
      const race = await Promise.all([
        api("put", path, a.cookie, update),
        api("put", path, a.cookie, update),
      ]);
      expect(race.map((r) => r.status).toSorted((left, right) => left - right)).toEqual([200, 409]);
      await qb("post", `questions/${q.id}/archive`, {
        expectedEdit: q.edit,
        reason: "Withdrawn",
      }).expect(200);
      expect(body(await api("get", path, a.cookie).expect(200))).toMatchObject({
        edit: 2,
        sections: [{ questions: [{ itemId: q.id, revisionId: q.head.id, content: null }] }],
      });
      await api("put", path, a.cookie, { ...update, expectedEdit: 2 }).expect(200);
      // Force the last write (the audit event) to fail, after replacing the layout.
      // The constraint is confined to this disposable test and removed even on failure.
      const migrator = await connectAsMigrator();
      try {
        await migrator.query(
          "ALTER TABLE audit_logs ADD CONSTRAINT fixture_block_paper_save CHECK (action <> 'paper.update') NOT VALID",
        );
        await api("put", path, a.cookie, {
          ...update,
          expectedEdit: 3,
          title: "Failed edit",
          sections: [],
        }).expect(500);
      } finally {
        await migrator.query(
          "ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS fixture_block_paper_save",
        );
        await migrator.end();
      }
      expect(body(await api("get", path, a.cookie).expect(200))).toMatchObject({
        edit: 3,
        title: "Midterm",
        sections: [{ questions: [{ revisionId: q.head.id }] }],
      });
      await api("post", path + "/discard", b.cookie, { expectedEdit: 3 }).expect(404);
      await api("post", path + "/discard", a.cookie, { expectedEdit: 2 }).expect(409);
      const grant = await db.institutionCategoryGrant.findFirstOrThrow({
        where: { institutionId: a.id, revokedAt: null },
      });
      await db.institutionCategoryGrant.update({
        where: { id: grant.id },
        data: { revokedAt: new Date(), revokedById: ownerId },
      });
      await api("get", path, a.cookie).expect(404);
      await api("post", path + "/discard", a.cookie, { expectedEdit: 3 }).expect(404);
      expect(await db.examPaper.count({ where: { id: result.id, edit: 3 } })).toBe(1);
    });
  });

  describe("Authoring and validation", () => {
    it("creates a single-correct MCQ draft; answers and solutions only through the audited secret route", async () => {
      const q = await create(mcq(neet));
      expect(q.head).toMatchObject({ number: 1, state: "DRAFT", edit: 0, hasSecret: true });
      expect(q.currentRevisionId).toBeNull();
      expect(q.events.map((e) => e.action)).toEqual(["CREATED"]);
      const serialized = JSON.stringify(q);
      expect(serialized).not.toContain("SECRET-SOLUTION");
      expect(serialized).not.toMatch(/"answer"|"solution"|"correct"/);
      const revision = await qb("get", `revisions/${q.head.id}`).expect(200);
      expect(JSON.stringify(revision.body)).not.toContain("SECRET-SOLUTION");

      const audits = await db.auditLog.count({
        where: { action: "question.answers.read", targetId: q.head.id },
      });
      const secret = body<{ answer: { optionId: string }; solution: unknown }>(
        await qb("get", `revisions/${q.head.id}/secret`).expect(200),
      );
      expect(secret.answer.optionId).toBe(q.head.options[0]?.id);
      expect(JSON.stringify(secret.solution)).toContain("SECRET-SOLUTION");
      expect(
        await db.auditLog.count({
          where: { action: "question.answers.read", targetId: q.head.id },
        }),
      ).toBe(audits + 1);
      expect(
        await db.auditLog.count({ where: { action: "question.created", targetId: q.id } }),
      ).toBe(1);
    });

    it("keeps format, structure, difficulty and PYQ metadata independent", async () => {
      const ids = [randomUUID(), randomUUID(), randomUUID()];
      const multiple = await create(
        mcq(neet, {
          format: "MULTIPLE",
          structures: ["STATEMENT", "ASSERTION_REASON"],
          difficulty: "HARD",
          options: ids.map((id, i) => ({ id, body: doc("Statement " + i) })),
          answer: { v: 1, kind: "multiple", optionIds: [ids[0], ids[2]] },
        }),
      );
      expect(multiple.head).toMatchObject({ state: "DRAFT" });
      const numerical = await create(
        mcq(neet, {
          format: "NUMERICAL",
          structures: ["GRAPH"],
          difficulty: "MEDIUM",
          options: [],
          answer: { v: 1, kind: "numerical", value: "9.81", tolerance: "0.01", unit: "m/s²" },
        }),
      );
      expect(numerical.head.options).toEqual([]);
      const blank = await create(
        mcq(neet, {
          format: "BLANK",
          body: para(
            text("Water boils at "),
            { kind: "blank", id: "b1" },
            text(" °C at sea level."),
          ),
          options: [],
          answer: { v: 1, kind: "blank", blanks: { b1: ["100", "100.0"] } },
        }),
      );
      expect(blank.head.state).toBe("DRAFT");
      const left = [randomUUID(), randomUUID()];
      const right = [randomUUID(), randomUUID()];
      await create(
        mcq(neet, {
          format: "MATCH",
          options: [],
          left: left.map((id, i) => ({ id, body: doc("Left " + i) })),
          right: right.map((id, i) => ({ id, body: doc("Right " + i) })),
          answer: {
            v: 1,
            kind: "match",
            pairs: { [left[0] ?? ""]: right[1], [left[1] ?? ""]: right[0] },
          },
        }),
      );
      await create(
        mcq(neet, { format: "DESCRIPTIVE", options: [], answer: { v: 1, kind: "descriptive" } }),
      );
    });

    it("refuses unsafe or malformed content with field errors", async () => {
      const cases: [Body, RegExp][] = [
        [{ body: { v: 1, blocks: [{ kind: "html", html: "<b>x</b>" }] } }, /^body/],
        [{ body: { v: 2, blocks: [] } }, /^body/],
        [
          { body: { v: 1, blocks: [{ kind: "math", latex: "\\href{https://example.test}{x}" }] } },
          /^body/,
        ],
        [{ body: { v: 1, blocks: [{ kind: "math", latex: "\\frac{1}{" }] } }, /^body/],
        [{ body: doc("bad \u202e override") }, /^body/],
        [{ body: doc("nul \u0000 byte") }, /^body/],
        [
          {
            body: {
              v: 1,
              blocks: [{ kind: "image", assetId: "data:image/png;base64," + PNG, alt: "inline" }],
            },
          },
          /^body/,
        ],
        [{ format: "TRUE_FALSE" }, /^format$/],
        [{ structures: ["PUZZLE"] }, /^structures$/],
        [{ difficulty: "IMPOSSIBLE" }, /^difficulty$/],
        [{ language: "fr" }, /^language$/],
        [{ marks: "-4" }, /^marks$/],
        [{ marks: "1", negativeMarks: "2" }, /^negativeMarks$/],
        [{ answer: { v: 1, kind: "single", optionId: randomUUID() } }, /^answer/],
        [{ answer: { v: 1, kind: "multiple", optionIds: [] } }, /^answer/],
        [{ sources: [{ kind: "RUMOUR" }] }, /^sources/],
      ];
      for (const [override, field] of cases) {
        const response = await qb("post", "questions", mcq(neet, override));
        expect(response.status, JSON.stringify(override)).toBe(400);
        const errors = body<{ errors?: { field: string }[] }>(response).errors ?? [];
        expect(
          errors.some((e) => field.test(e.field)),
          JSON.stringify({ override, errors }),
        ).toBe(true);
      }
      // A numerical answer must be a decimal, never an expression.
      const numerical = await qb(
        "post",
        "questions",
        mcq(neet, {
          format: "NUMERICAL",
          options: [],
          answer: { v: 1, kind: "numerical", value: "2+2" },
        }),
      ).expect(400);
      expect(JSON.stringify(numerical.body)).toContain("answer.value");
      expect(
        await db.questionBankItem.count({ where: { cohort: "PHOTON", createdById: randomUUID() } }),
      ).toBe(0);
    });

    it("accepts mathematics, chemistry and Hindi and Kannada text, and stores it normalised", async () => {
      const q = await create(
        mcq(neet, {
          language: "hi",
          body: {
            v: 1,
            blocks: [
              {
                kind: "paragraph",
                children: [
                  text("कोशिका का ऊर्जा केंद्र कौन सा है? "),
                  { kind: "math", latex: "\\sqrt{x^2+y_1}" },
                ],
              },
              { kind: "math", latex: "\\frac{a}{b} + \\alpha\\beta\\gamma + 6.02\\times10^{23}" },
              { kind: "math", latex: "\\ce{2H2 + O2 -> 2H2O}" },
              {
                kind: "paragraph",
                children: [
                  text("ಜೀವಕೋಶದ ಶಕ್ತಿ ಕೇಂದ್ರ"),
                  text("2"),
                  { kind: "text", text: "3", marks: ["sup"] },
                ],
              },
              {
                kind: "table",
                header: true,
                rows: [
                  [[text("x")], [text("y")]],
                  [[text("1")], [{ kind: "math", latex: "x^2" }]],
                ],
              },
            ],
          },
        }),
      );
      const revision = body<{ body: { blocks: Body[] } }>(
        await qb("get", `revisions/${q.head.id}`).expect(200),
      );
      expect(JSON.stringify(revision.body.blocks)).toContain("ಜೀವಕೋಶದ");
      expect(JSON.stringify(revision.body.blocks)).toContain("\\\\ce{2H2 + O2 -> 2H2O}");
      // Decomposed input is stored composed (NFC).
      const decomposed = await create(mcq(neet, { body: doc("Cafe\u0301 " + tag()) }));
      const stored = body<{ body: { blocks: { children: { text: string }[] }[] } }>(
        await qb("get", `revisions/${decomposed.head.id}`).expect(200),
      );
      expect(stored.body.blocks[0]?.children[0]?.text.startsWith("Café")).toBe(true);
    });

    it("places questions only in an active edition of their own category", async () => {
      const draft = await place("DRAFTED", false);
      const crossVersion = await qb("post", "questions", mcq(neet, { versionId: jee.versionId }));
      expect([400, 404, 409]).toContain(crossVersion.status);
      const crossOffering = await qb(
        "post",
        "questions",
        mcq(neet, { offeringId: jee.offeringId }),
      );
      expect([400, 404, 409]).toContain(crossOffering.status);
      const crossChapter = await qb(
        "post",
        "questions",
        mcq(neet, { chapterId: jee.chapterId, topicId: null }),
      );
      expect([400, 404, 409]).toContain(crossChapter.status);
      const notActive = await qb("post", "questions", mcq(draft));
      expect([400, 404, 409]).toContain(notActive.status);
      await qb("post", "questions", mcq(neet, { categoryId: randomUUID() })).expect((r) =>
        expect([400, 404, 409]).toContain(r.status),
      );
    });

    it("lists drafts with server-side filters, search, sorting and bounded pages", async () => {
      const marker = "zebrafish" + tag();
      const hard = await create(
        mcq(neet, { difficulty: "HARD", body: doc(`About ${marker} one`) }),
      );
      await create(mcq(neet, { difficulty: "EASY", body: doc(`About ${marker} two`) }));
      await create(mcq(jee, { difficulty: "HARD", body: doc(`About ${marker} three`) }));
      const all = body<Page>(await qb("get", `questions?q=${marker}`).expect(200));
      expect(all.total).toBe(3);
      const filtered = body<Page>(
        await qb(
          "get",
          `questions?q=${marker}&difficulty=HARD&categoryId=${neet.categoryId}`,
        ).expect(200),
      );
      expect(filtered.items.map((i) => i.id)).toEqual([hard.id]);
      const prefix = body<Page>(await qb("get", `questions?q=${marker.slice(0, 8)}`).expect(200));
      expect(prefix.total).toBeGreaterThanOrEqual(3);
      const paged = body<Page>(
        await qb("get", `questions?q=${marker}&limit=2&offset=2&order=created`).expect(200),
      );
      expect(paged.items).toHaveLength(1);
      await qb("get", "questions?limit=51").expect(400);
      await qb("get", "questions?offset=10001").expect(400);
      await qb("get", "questions?status=SOMETHING").expect(400);
      const drafts = body<Page>(await qb("get", `questions?q=${marker}&status=DRAFT`).expect(200));
      expect(drafts.total).toBe(3);
    });
  });

  describe("Review and publication", () => {
    it("publishes through review; a published revision never changes and edits make a new revision", async () => {
      const q = await create(mcq(neet));
      const submitted = await submit(q);
      expect(submitted.head.state).toBe("IN_REVIEW");
      // In review, content is frozen.
      await qb("put", `revisions/${q.head.id}`, {
        ...revise(neet),
        expectedEdit: submitted.head.edit,
      }).expect(409);
      // The Owner reviews their own work only with an explicit acknowledgement.
      const unacknowledged = await qb("post", `revisions/${q.head.id}/approve`, {
        expectedEdit: submitted.head.edit,
      }).expect(409);
      expect(body(unacknowledged).code).toBe("self_review_unconfirmed");
      const approved = await approve(submitted);
      expect(approved.head.state).toBe("APPROVED");
      const live = await publish(approved);
      expect(live.head.state).toBe("PUBLISHED");
      expect(live.currentRevisionId).toBe(q.head.id);
      await qb("put", `revisions/${q.head.id}`, {
        ...revise(neet),
        expectedEdit: live.head.edit,
      }).expect(409);
      await qb("post", `revisions/${q.head.id}/submit`, { expectedEdit: live.head.edit }).expect(
        409,
      );

      // Editing a published question starts revision 2, copied from revision 1.
      const editing = body<Detail>(
        await qb("post", `questions/${q.id}/revisions`, { expectedEdit: live.edit }).expect(201),
      );
      expect(editing.head).toMatchObject({ number: 2, state: "DRAFT", hasSecret: true });
      expect(editing.current?.id).toBe(q.head.id);
      await qb("post", `questions/${q.id}/revisions`, { expectedEdit: editing.edit }).expect(409);
      const changed = body<Detail>(
        await qb("put", `revisions/${editing.head.id}`, {
          ...revise(neet, { difficulty: "MEDIUM", body: doc("Corrected wording " + tag()) }),
          answer: undefined,
          solution: undefined,
          options: editing.head.options.map((o, i) => ({ id: o.id, body: doc("Option " + i) })),
          expectedEdit: editing.head.edit,
        }).expect(200),
      );
      // The published revision is untouched while the draft changes.
      const first = body<{ difficulty: string; state: string }>(
        await qb("get", `revisions/${q.head.id}`).expect(200),
      );
      expect(first).toMatchObject({ difficulty: "EASY", state: "PUBLISHED" });
      const second = await publish(await approve(await submit(changed)));
      expect(second.currentRevisionId).toBe(editing.head.id);
      expect(second.revisions.map((r) => [r.number, r.state])).toEqual([
        [2, "PUBLISHED"],
        [1, "SUPERSEDED"],
      ]);
      expect(second.events.map((e) => e.action)).toEqual(
        expect.arrayContaining([
          "CREATED",
          "SUBMITTED",
          "APPROVED",
          "PUBLISHED",
          "REVISION_STARTED",
          "EDITED",
          "SUPERSEDED",
        ]),
      );
      // The answer key was kept through the copy.
      const secret = body<{ answer: { optionId: string } }>(
        await qb("get", `revisions/${editing.head.id}/secret`).expect(200),
      );
      expect(secret.answer.optionId).toBe(editing.head.options[0]?.id);
    });

    it("checks completeness before review and returns every problem", async () => {
      const q = await create(
        mcq(neet, { solution: null, difficulty: null, chapterId: null, topicId: null }),
      );
      const refused = await qb("post", `revisions/${q.head.id}/submit`, {
        expectedEdit: q.head.edit,
      }).expect(409);
      expect(body(refused).code).toBe("incomplete");
      const fields = (body<{ errors: { field: string }[] }>(refused).errors ?? []).map(
        (e) => e.field,
      );
      expect(fields).toEqual(expect.arrayContaining(["solution", "difficulty", "chapterId"]));
      const duplicate = await create(
        mcq(neet, { options: [{ body: doc("Same") }, { body: doc("Same") }], answer: undefined }),
      );
      const twice = await qb("post", `revisions/${duplicate.head.id}/submit`, {
        expectedEdit: duplicate.head.edit,
      }).expect(409);
      expect(JSON.stringify(body(twice))).toContain("identical");
      const diagram = await create(mcq(neet, { structures: ["DIAGRAM"] }));
      const noImage = await qb("post", `revisions/${diagram.head.id}/submit`, {
        expectedEdit: diagram.head.edit,
      }).expect(409);
      expect(JSON.stringify(body(noImage))).toMatch(/image/i);
    });

    it("returns rejected work to its author with a reason, and refuses stale or invalid transitions", async () => {
      const q = await submit(await create(mcq(neet)));
      await qb("post", `revisions/${q.head.id}/reject`, {
        expectedEdit: q.head.edit,
        reason: "  ",
      }).expect(400);
      await qb("post", `revisions/${q.head.id}/reject`, {
        expectedEdit: q.head.edit + 5,
        reason: "Stale",
      }).expect(409);
      const rejected = body<Detail>(
        await qb("post", `revisions/${q.head.id}/reject`, {
          expectedEdit: q.head.edit,
          reason: "Option B is also arguable",
        }).expect(200),
      );
      expect(rejected.head.state).toBe("DRAFT");
      expect(rejected.events[0]).toMatchObject({
        action: "REJECTED",
        reason: "Option B is also arguable",
      });
      await qb("post", `revisions/${q.head.id}/publish`, {
        expectedEdit: rejected.head.edit,
      }).expect(409);
      await qb("post", `revisions/${q.head.id}/approve`, {
        expectedEdit: rejected.head.edit,
        acknowledgeSelfReview: true,
      }).expect(409);
      // A never-published draft is archived, not discarded.
      await qb("post", `revisions/${q.head.id}/discard`, {
        expectedEdit: rejected.head.edit,
      }).expect(409);
      await qb("post", `revisions/${randomUUID()}/submit`, { expectedEdit: 0 }).expect(404);
      await qb("get", `questions/${randomUUID()}`).expect(404);
    });

    it("discards a pending change, duplicates as a new question, archives and restores", async () => {
      const live = await published(mcq(neet));
      const editing = body<Detail>(
        await qb("post", `questions/${live.id}/revisions`, { expectedEdit: live.edit }).expect(201),
      );
      const discarded = body<Detail>(
        await qb("post", `revisions/${editing.head.id}/discard`, {
          expectedEdit: editing.head.edit,
        }).expect(200),
      );
      expect(discarded.head.id).toBe(live.head.id);
      expect(discarded.revisions.find((r) => r.number === 2)?.state).toBe("DISCARDED");

      const copy = body<Detail>(
        await qb("post", `revisions/${live.head.id}/duplicate`).expect(201),
      );
      expect(copy.id).not.toBe(live.id);
      expect(copy.head).toMatchObject({ number: 1, state: "DRAFT", hasSecret: true });
      expect(copy.events[0]?.action).toBe("DUPLICATED");

      const archived = body<Detail>(
        await qb("post", `questions/${live.id}/archive`, {
          expectedEdit: discarded.edit,
          reason: "Outdated",
        }).expect(200),
      );
      expect(archived.isArchived).toBe(true);
      expect(await db.questionSearch.count({ where: { itemId: live.id } })).toBe(0);
      await qb("post", `questions/${live.id}/revisions`, { expectedEdit: archived.edit }).expect(
        409,
      );
      const restored = body<Detail>(
        await qb("post", `questions/${live.id}/restore`, { expectedEdit: archived.edit }).expect(
          200,
        ),
      );
      expect(restored.isArchived).toBe(false);
      expect(await db.questionSearch.count({ where: { itemId: live.id } })).toBe(1);
      expect(restored.revisions.map((r) => r.state)).toContain("PUBLISHED");
    });

    it("decides at every publication whether papers can be printed with the question, and shows it to nobody by its answer", async () => {
      const hindi = "\u0939\u093f\u0928\u094d\u0926\u0940";
      const rowsOf = (itemId: string) =>
        db.questionSearch.findMany({
          where: { itemId },
          select: { revisionId: true, printable: true },
        });
      const revised = async (live: Detail, overrides: Body) => {
        const editing = body<Detail>(
          await qb("post", `questions/${live.id}/revisions`, { expectedEdit: live.edit }).expect(
            201,
          ),
        );
        // A draft is offered to no paper, and changes nothing of what is published.
        const before = await rowsOf(live.id);
        const changed = body<Detail>(
          await qb("put", `revisions/${editing.head.id}`, {
            ...revise(neet, overrides),
            expectedEdit: editing.head.edit,
          }).expect(200),
        );
        expect(await rowsOf(live.id)).toEqual(before);
        return publish(await approve(await submit(changed)));
      };

      const draft = await create(mcq(neet, { body: doc(hindi) }));
      expect(await rowsOf(draft.id)).toEqual([]);
      let live = await publish(await approve(await submit(draft)));
      for (const [overrides, printable] of [
        [{}, true],
        [{ solution: doc("SECRET " + hindi) }, false],
        [{ solution: para({ kind: "math", latex: 'x \\char"0939' }) }, false],
        [{ solution: para({ kind: "math", latex: "x \\alpha" }) }, true],
        [{ body: doc(hindi) }, false],
      ] as const) {
        live = await revised(live, overrides);
        expect(await rowsOf(live.id)).toEqual([{ revisionId: live.currentRevisionId, printable }]);
      }

      // The same after it was archived and restored.
      const archived = body<Detail>(
        await qb("post", `questions/${live.id}/archive`, {
          expectedEdit: live.edit,
          reason: "Outdated",
        }).expect(200),
      );
      expect(await rowsOf(live.id)).toEqual([]);
      await qb("post", `questions/${live.id}/restore`, { expectedEdit: archived.edit }).expect(200);
      expect(await rowsOf(live.id)).toEqual([
        { revisionId: live.currentRevisionId, printable: false },
      ]);
    });

    it("needs a recent sign-in to publish, archive and restore", async () => {
      const approved = await approve(await submit(await create(mcq(neet))));
      const stale = await session(ownerId);
      await age(stale);
      await qb(
        "post",
        `revisions/${approved.head.id}/publish`,
        { expectedEdit: approved.head.edit },
        stale,
      ).expect(401);
      // Nothing changed.
      expect(
        body<{ state: string }>(await qb("get", `revisions/${approved.head.id}`).expect(200)).state,
      ).toBe("APPROVED");
      const live = await publish(approved);
      await qb("post", `questions/${live.id}/archive`, { expectedEdit: live.edit }, stale).expect(
        401,
      );
    });

    it("lets exactly one of two racing edits and publications win", async () => {
      const q = await create(mcq(neet));
      const edits = await Promise.all(
        [1, 2].map((n) =>
          qb("put", `revisions/${q.head.id}`, {
            ...revise(neet, { body: doc("Racing edit " + n) }),
            answer: undefined,
            solution: undefined,
            options: q.head.options.map((o, i) => ({ id: o.id, body: doc("Choice " + i) })),
            expectedEdit: q.head.edit,
          }),
        ),
      );
      expect(edits.map((r) => r.status).toSorted((left, right) => left - right)).toEqual([
        200, 409,
      ]);
      const fresh = body<Detail>(await qb("get", `questions/${q.id}`).expect(200));
      const approved = await approve(await submit(fresh));
      const publications = await Promise.all(
        [1, 2].map(() =>
          qb("post", `revisions/${approved.head.id}/publish`, { expectedEdit: approved.head.edit }),
        ),
      );
      expect(publications.map((r) => r.status).toSorted((left, right) => left - right)).toEqual([
        200, 409,
      ]);
      expect(await db.questionSearch.count({ where: { itemId: q.id } })).toBe(1);
      expect(await db.questionEvent.count({ where: { itemId: q.id, action: "PUBLISHED" } })).toBe(
        1,
      );
    });

    it("refuses to publish once the placement is no longer active, leaving everything as it was", async () => {
      const temporary = await place("RETIRING");
      const approved = await approve(await submit(await create(mcq(temporary))));
      await taxonomy(`versions/${temporary.versionId}/retire`, { expectedEdit: 1 }).expect((r) =>
        expect(r.status).toBe(200),
      );
      const refused = await qb("post", `revisions/${approved.head.id}/publish`, {
        expectedEdit: approved.head.edit,
      });
      expect([400, 404, 409]).toContain(refused.status);
      const after = body<Detail>(await qb("get", `questions/${approved.id}`).expect(200));
      expect(after).toMatchObject({ currentRevisionId: null, edit: approved.edit });
      expect(after.head.state).toBe("APPROVED");
      expect(await db.questionSearch.count({ where: { itemId: approved.id } })).toBe(0);
    });
  });

  describe("Permissions", () => {
    it("requires question permissions; DENY wins over ALLOW", async () => {
      const none = await staff([]);
      await qb("get", "questions", undefined, none.cookie).expect(403);
      const reader = await staff(["question.read"]);
      await qb("get", "questions", undefined, reader.cookie).expect(200);
      await qb(
        "post",
        "questions",
        mcq(neet, { answer: undefined, solution: undefined }),
        reader.cookie,
      ).expect(403);
      // An explicit DENY removes a permission the request needs, whatever else is allowed.
      const denied = await staff(["question.write", "question.answers.read"], ["question.read"]);
      await qb(
        "post",
        "questions",
        mcq(neet, { answer: undefined, solution: undefined }),
        denied.cookie,
      ).expect(403);
      const learner = await session(await user("LEARNER"), false);
      await qb("get", "questions", undefined, learner).expect((r) =>
        expect([401, 403]).toContain(r.status),
      );
      await qb("get", "questions", undefined, "").expect(401);
    });

    it("keeps answers and solutions behind question.answers.read", async () => {
      const writer = await staff(["question.read", "question.write"]);
      // Without answers.read a writer cannot set or read the key ...
      await qb("post", "questions", mcq(neet), writer.cookie).expect(403);
      const q = await create(mcq(neet, { answer: undefined, solution: undefined }), writer.cookie);
      await qb("get", `revisions/${q.head.id}/secret`, undefined, writer.cookie).expect(403);
      // ... but can still edit the prompt, which keeps the stored key.
      const keyed = await create(mcq(neet));
      const editing = body<Detail>(await qb("get", `questions/${keyed.id}`).expect(200));
      await qb(
        "put",
        `revisions/${keyed.head.id}`,
        {
          ...revise(neet, { body: doc("Edited by a writer " + tag()) }),
          answer: undefined,
          solution: undefined,
          options: editing.head.options.map((o, i) => ({ id: o.id, body: doc("Choice " + i) })),
          expectedEdit: editing.head.edit,
        },
        writer.cookie,
      ).expect(200);
      const kept = body<{ answer: { optionId: string }; solution: unknown }>(
        await qb("get", `revisions/${keyed.head.id}/secret`).expect(200),
      );
      expect(kept.answer.optionId).toBe(editing.head.options[0]?.id);
      const answers = await staff(["question.read", "question.answers.read"], []);
      await qb("get", `revisions/${keyed.head.id}/secret`, undefined, answers.cookie).expect(200);
      // Turning the same grant into an explicit DENY takes effect on the next request.
      await db.userPermission.updateMany({
        where: { userId: answers.id, permission: { key: "question.answers.read" } },
        data: { effect: "DENY" },
      });
      await qb("get", `revisions/${keyed.head.id}/secret`, undefined, answers.cookie).expect(403);
      const deniedAnswers = await staff(["question.read"], ["question.answers.read"]);
      await qb("get", `revisions/${keyed.head.id}/secret`, undefined, deniedAnswers.cookie).expect(
        403,
      );
    });

    it("never lets Staff approve their own work; another reviewer may", async () => {
      const keys = ["question.read", "question.write", "question.answers.read", "question.review"];
      const author = await staff(keys);
      const reviewer = await staff(keys);
      const q = await submit(await create(mcq(neet), author.cookie), author.cookie);
      const own = await qb(
        "post",
        `revisions/${q.head.id}/approve`,
        { expectedEdit: q.head.edit, acknowledgeSelfReview: true },
        author.cookie,
      ).expect(403);
      expect(body(own).code).toBe("self_review");
      // An editor of the revision is a contributor too.
      const approved = await approve(q, reviewer.cookie);
      expect(approved.head.state).toBe("APPROVED");
      const publisher = await staff(["question.read", "question.publish"]);
      await qb(
        "post",
        `revisions/${q.head.id}/publish`,
        { expectedEdit: approved.head.edit },
        author.cookie,
      ).expect(403);
      const live = await publish(approved, publisher.cookie);
      expect(live.head.state).toBe("PUBLISHED");
      // A reviewer who edited a later draft cannot approve it either.
      const editing = body<Detail>(
        await qb(
          "post",
          `questions/${q.id}/revisions`,
          { expectedEdit: live.edit },
          author.cookie,
        ).expect(201),
      );
      const edited = body<Detail>(
        await qb(
          "put",
          `revisions/${editing.head.id}`,
          {
            ...revise(neet, { body: doc("Reviewer edit " + tag()) }),
            answer: undefined,
            solution: undefined,
            options: editing.head.options.map((o, i) => ({ id: o.id, body: doc("Pick " + i) })),
            expectedEdit: editing.head.edit,
          },
          reviewer.cookie,
        ).expect(200),
      );
      const submitted = await submit(edited, author.cookie);
      await qb(
        "post",
        `revisions/${editing.head.id}/approve`,
        { expectedEdit: submitted.head.edit },
        reviewer.cookie,
      ).expect(403);
    });

    it("keeps administrators out of the institution browser and institutions out of administration", async () => {
      const licensed = await institution([neet.categoryId]);
      await qb("get", "questions", undefined, licensed.cookie).expect(403);
      await qb("post", "questions", mcq(neet), licensed.cookie).expect(403);
      for (const cookie of [owner, (await staff(["question.read"])).cookie]) {
        const refused = await bank("questions", cookie).expect(403);
        expect(body(refused).code).toBe("institution_only");
      }
    });
  });

  describe("Institution browser", () => {
    it("shows only published questions of licensed categories, without answers or solutions", async () => {
      const marker = "kelp" + tag();
      const live = await published(
        mcq(neet, { body: doc(`Seaweed ${marker} question`), difficulty: "MEDIUM" }),
      );
      const draft = await create(mcq(neet, { body: doc(`Seaweed ${marker} draft`) }));
      const other = await published(mcq(jee, { body: doc(`Seaweed ${marker} other category`) }));
      const licensed = await institution([neet.categoryId]);

      const page = body<Page>(await bank(`questions?q=${marker}`, licensed.cookie).expect(200));
      expect(page.items.map((i) => i.id)).toEqual([live.id]);
      expect(page.counts).toMatchObject({ difficulty: { MEDIUM: 1 }, format: { SINGLE: 1 } });
      const preview = await bank(`questions/${live.id}`, licensed.cookie).expect(200);
      for (const response of [page, preview.body]) {
        const serialized = JSON.stringify(response);
        expect(serialized).not.toContain("SECRET-SOLUTION");
        expect(serialized).not.toMatch(/"answer"|"solution"|"hasSecret"|"correct"/);
      }
      expect(body<{ pyq: { examName: string; examYear: number }[] }>(preview).pyq).toEqual([
        expect.objectContaining({ examName: "NEET", examYear: 2023 }),
      ]);
      // Direct identifiers outside the licence or not published are simply not found.
      await bank(`questions/${draft.id}`, licensed.cookie).expect(404);
      await bank(`questions/${other.id}`, licensed.cookie).expect(404);
      await bank(`questions?categoryId=${jee.categoryId}`, licensed.cookie).expect(404);
      await bank(`categories/${jee.categoryId}/editions`, licensed.cookie).expect(404);
      await bank(`editions/${jee.versionId}/outline`, licensed.cookie).expect(404);
      await bank(`facets?category=${jee.categoryId}`, licensed.cookie).expect(404);
      const editions = body<{ items: { versionId: string }[] }>(
        await bank(`categories/${neet.categoryId}/editions`, licensed.cookie).expect(200),
      );
      expect(editions.items.map((e) => e.versionId)).toContain(neet.versionId);
      const outline = body<{ subjects: { chapters: { id: string }[] }[] }>(
        await bank(`editions/${neet.versionId}/outline`, licensed.cookie).expect(200),
      );
      expect(outline.subjects[0]?.chapters[0]?.id).toBe(neet.chapterId);
      const facets = body<{ exams: string[]; years: number[] }>(
        await bank("facets", licensed.cookie).expect(200),
      );
      expect(facets.exams).toContain("NEET");
      expect(facets.years).toContain(2023);
      // A new revision in progress does not leak: institutions still see the published one.
      const editing = body<Detail>(
        await qb("post", `questions/${live.id}/revisions`, { expectedEdit: live.edit }).expect(201),
      );
      await qb("put", `revisions/${editing.head.id}`, {
        ...revise(neet, { body: doc(`Unpublished ${marker} wording`) }),
        answer: undefined,
        solution: undefined,
        options: editing.head.options.map((o) => ({ id: o.id, body: doc("x " + o.id) })),
        expectedEdit: editing.head.edit,
      }).expect(200);
      const still = body<{ revisionId: string }>(
        await bank(`questions/${live.id}`, licensed.cookie).expect(200),
      );
      expect(still.revisionId).toBe(live.head.id);
      expect(
        body<Page>(await bank(`questions?q=Unpublished ${marker}`, licensed.cookie).expect(200))
          .total,
      ).toBe(0);
      // Archived questions leave the browser.
      const current = body<Detail>(await qb("get", `questions/${live.id}`).expect(200));
      await qb("post", `revisions/${editing.head.id}/discard`, {
        expectedEdit: current.head.edit,
      }).expect(200);
      const afterDiscard = body<Detail>(await qb("get", `questions/${live.id}`).expect(200));
      await qb("post", `questions/${live.id}/archive`, { expectedEdit: afterDiscard.edit }).expect(
        200,
      );
      await bank(`questions/${live.id}`, licensed.cookie).expect(404);
    });

    it("filters by placement, difficulty, format, structure, PYQ and text, in Hindi and Kannada too", async () => {
      const at = await place("FILTERS");
      const hindi = await published(
        mcq(at, { language: "hi", difficulty: "HARD", body: doc("प्रकाश संश्लेषण किस अंग में होता है?") }),
      );
      const kannada = await published(
        mcq(at, {
          language: "kn",
          structures: ["STATEMENT"],
          topicId: null,
          body: doc("ದ್ಯುತಿಸಂಶ್ಲೇಷಣೆ ಎಲ್ಲಿ ನಡೆಯುತ್ತದೆ?"),
          sources: [{ kind: "PYQ", examName: "KCET", examYear: 2021 }],
        }),
      );
      const original = await published(
        mcq(at, { sources: [{ kind: "ORIGINAL" }], difficulty: "MEDIUM" }),
      );
      const licensed = await institution([at.categoryId]);
      const ids = async (query: string) =>
        body<Page>(
          await bank(`questions?categoryId=${at.categoryId}&${query}`, licensed.cookie).expect(200),
        )
          .items.map((i) => i.id)
          .toSorted();
      expect(await ids("")).toEqual([hindi.id, kannada.id, original.id].toSorted());
      expect(await ids("difficulty=HARD")).toEqual([hindi.id]);
      expect(await ids("difficulty=HARD,MEDIUM")).toEqual([hindi.id, original.id].toSorted());
      expect(await ids("structure=STATEMENT")).toEqual([kannada.id]);
      expect(await ids("format=NUMERICAL")).toEqual([]);
      expect(await ids(`topicId=${at.topicId}`)).toEqual([hindi.id, original.id].toSorted());
      expect(await ids(`chapterId=${at.chapterId}`)).toHaveLength(3);
      expect(await ids("pyq=true")).toEqual([hindi.id, kannada.id].toSorted());
      expect(await ids("pyq=false")).toEqual([original.id]);
      expect(await ids("pyqExam=KCET")).toEqual([kannada.id]);
      expect(await ids("pyqYear=2023")).toEqual([hindi.id]);
      expect(await ids("pyqExam=KCET&pyqYear=2023")).toEqual([]);
      expect(await ids(`q=${encodeURIComponent("संश्लेषण")}`)).toEqual([hindi.id]);
      expect(await ids(`q=${encodeURIComponent("ದ್ಯುತಿಸಂಶ್ಲೇಷಣೆ")}`)).toEqual([kannada.id]);
      expect(await ids("q=powerhouse")).toEqual([original.id]);
      const sorted = body<Page>(
        await bank(
          `questions?categoryId=${at.categoryId}&sort=oldest&limit=2`,
          licensed.cookie,
        ).expect(200),
      );
      expect(sorted.items.map((i) => i.id)).toEqual([hindi.id, kannada.id]);
      expect(sorted.total).toBe(3);
      const last = body<Page>(
        await bank(
          `questions?categoryId=${at.categoryId}&sort=oldest&limit=2&offset=2`,
          licensed.cookie,
        ).expect(200),
      );
      expect(last.items.map((i) => i.id)).toEqual([original.id]);
      await bank("questions?limit=500", licensed.cookie).expect(400);
      await bank("questions?difficulty=EXTREME", licensed.cookie).expect(400);
    });

    it("refuses institutions without a licence, an active period or an active account", async () => {
      const live = await published(mcq(neet));
      const unlicensed = await institution([]);
      expect(body<Page>(await bank("questions", unlicensed.cookie).expect(200)).total).toBe(0);
      await bank(`questions/${live.id}`, unlicensed.cookie).expect(404);
      const expired = await institution([neet.categoryId], "expired");
      expect(body(await bank("questions", expired.cookie).expect(403)).code).toBe(
        "subscription_inactive",
      );
      await bank(`questions/${live.id}`, expired.cookie).expect(403);
      const unpaid = await institution([neet.categoryId], "none");
      await bank("questions", unpaid.cookie).expect(403);

      const suspended = await institution([neet.categoryId]);
      await bank(`questions/${live.id}`, suspended.cookie).expect(200);
      await admin("post", `${suspended.id}/suspend`, { reason: "Payment overdue" }).expect(200);
      await bank(`questions/${live.id}`, suspended.cookie).expect(401);
    });

    it("removes access as soon as the subscription period is cancelled", async () => {
      const live = await published(mcq(neet));
      const licensed = await institution([neet.categoryId]);
      await bank(`questions/${live.id}`, licensed.cookie).expect(200);
      const detail = body<{ periods: { id: string; state: string }[] }>(
        await admin("get", licensed.id).expect(200),
      );
      const active = detail.periods.find((p) => p.state === "active");
      await admin("post", `${licensed.id}/periods/${active?.id}/cancel`, {
        reason: "Cancelled",
      }).expect(200);
      await bank(`questions/${live.id}`, licensed.cookie).expect(403);
      await bank("questions", licensed.cookie).expect(403);
    });
  });

  describe("Images", () => {
    it("validates uploads by their bytes and deduplicates per category", async () => {
      const first = body<{ id: string; width: number; height: number; mimeType: string }>(
        await upload(neet.categoryId).expect(201),
      );
      expect(first).toMatchObject({ width: 1, height: 1, mimeType: "image/png" });
      const again = body<{ id: string }>(await upload(neet.categoryId).expect(201));
      expect(again.id).toBe(first.id);
      await upload(neet.categoryId, PNG, "image/gif").expect(400);
      await upload(
        neet.categoryId,
        Buffer.from("<svg onload=alert(1)>").toString("base64"),
        "image/png",
      ).expect(400);
      await upload(neet.categoryId, "not base64!!").expect(400);
      await upload(neet.categoryId, PNG, "image/svg+xml").expect(400);
      await upload(randomUUID()).expect(404);
      const gif = await upload(neet.categoryId, GIF, "image/gif").expect(201);
      expect(body<{ mimeType: string }>(gif).mimeType).toBe("image/gif");
      // Over the general 100 kB limit the upload route still accepts its own larger body.
      const large = Buffer.alloc(150_000, 0).toString("base64");
      await upload(neet.categoryId, large).expect(400);
      // The general limit still applies everywhere else.
      await qb("post", "questions", { ...mcq(neet), padding: "x".repeat(150_000) }).expect(413);
      // Reading needs question.read; the bytes are served privately and inline.
      const bytes = await qb("get", `media/${first.id}`).expect(200);
      expect(bytes.headers["content-type"]).toBe("image/png");
      expect(bytes.headers["cache-control"]).toBe("private, no-store");
      expect(bytes.headers["x-content-type-options"]).toBe("nosniff");
      await qb("get", `media/${first.id}`, undefined, (await staff([])).cookie).expect(403);
      await qb("get", `media/${randomUUID()}`).expect(404);
    });

    it("uses images only from the question's own category", async () => {
      const foreign = body<{ id: string }>(
        await upload(jee.categoryId, GIF, "image/gif").expect(201),
      );
      const refused = await qb(
        "post",
        "questions",
        mcq(neet, {
          body: {
            v: 1,
            blocks: [{ kind: "paragraph", children: [text("See")] }, image(foreign.id)],
          },
        }),
      ).expect(400);
      expect(JSON.stringify(body(refused))).toMatch(/image/i);
    });

    it("serves institutions prompt images of licensed published questions, never solution images", async () => {
      const prompt = body<{ id: string }>(await upload(neet.categoryId).expect(201));
      const solutionGif = body<{ id: string }>(
        await upload(neet.categoryId, GIF, "image/gif").expect(201),
      );
      const live = await published(
        mcq(neet, {
          structures: ["DIAGRAM"],
          body: {
            v: 1,
            blocks: [
              { kind: "paragraph", children: [text("Label the cell " + tag())] },
              image(prompt.id),
            ],
          },
          solution: {
            v: 1,
            blocks: [
              { kind: "paragraph", children: [text("SECRET-SOLUTION")] },
              image(solutionGif.id),
            ],
          },
        }),
      );
      const licensed = await institution([neet.categoryId]);
      const served = await bank(`media/${prompt.id}`, licensed.cookie).expect(200);
      expect(served.headers["content-type"]).toBe("image/png");
      await bank(`media/${solutionGif.id}`, licensed.cookie).expect(404);
      const outsider = await institution([jee.categoryId]);
      await bank(`media/${prompt.id}`, outsider.cookie).expect(404);
      // A reader without answers.read sees the prompt image but not the solution image.
      const reader = await staff(["question.read"]);
      await qb("get", `media/${prompt.id}`, undefined, reader.cookie).expect(200);
      await qb("get", `media/${solutionGif.id}`, undefined, reader.cookie).expect(404);
      await qb("post", `questions/${live.id}/archive`, { expectedEdit: live.edit }).expect(200);
      await bank(`media/${prompt.id}`, licensed.cookie).expect(404);
    });

    it("keeps serving the images of an institution's finalized papers, to that institution only", async () => {
      const prompt = await uploadVariant(neet.categoryId, "kept prompt " + tag());
      const passageImage = await uploadVariant(neet.categoryId, "kept passage " + tag());
      const solution = await uploadVariant(neet.categoryId, "kept solution " + tag());
      const passage = body<{ id: string }>(
        await qb("post", "passages", {
          categoryId: neet.categoryId,
          title: "Figure",
          language: "en",
          body: { v: 1, blocks: [image(passageImage)] },
        }).expect(201),
      );
      const q = await published(
        mcq(neet, {
          passageId: passage.id,
          passageOrder: 1,
          structures: ["PASSAGE"],
          body: { v: 1, blocks: [{ kind: "paragraph", children: [text("Label")] }, image(prompt)] },
          solution: { v: 1, blocks: [image(solution)] },
        }),
      );
      const a = await institution([neet.categoryId]);
      const b = await institution([neet.categoryId]);
      const papers = "institution/papers";
      const saved = async (cookie: string) => {
        const { id } = body<{ id: string }>(
          await api("post", papers, cookie, {
            categoryId: neet.categoryId,
            versionId: neet.versionId,
            title: "With figures",
            subtitle: "",
            instructions: "",
            subjects: [],
            expectedEdit: 0,
            sections: [
              {
                title: "A",
                instructions: "",
                marks: 100,
                negative: 0,
                questions: [{ revisionId: q.head.id }],
              },
            ],
          }).expect(201),
        );
        return body<{ id: string; digest: string }>(
          await api("get", `${papers}/${id}`, cookie).expect(200),
        );
      };
      const { id, digest: confirmed } = await saved(a.cookie);
      await saved(b.cookie); // stays a draft
      await api("post", `${papers}/${id}/finalize`, a.cookie, {
        expectedEdit: 1,
        digest: confirmed,
      }).expect(200);
      await qb("post", `questions/${q.id}/archive`, { expectedEdit: q.edit }).expect(200);
      const kept = [prompt, passageImage];
      for (const asset of kept) {
        await bank(`media/${asset}`, a.cookie).expect(200);
        await bank(`media/${asset}`, b.cookie).expect(404);
      }
      await bank(`media/${solution}`, a.cookie).expect(404);
      await api("post", `${papers}/${id}/archive`, a.cookie).expect(200);
      await bank(`media/${prompt}`, a.cookie).expect(200);
      // Without the licence the paper is closed, and its images with it.
      await db.institutionCategoryGrant.updateMany({
        where: { institutionId: a.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: ownerId },
      });
      for (const asset of kept) await bank(`media/${asset}`, a.cookie).expect(404);
    });

    it("keeps the answers and solutions of a finalized paper's own revisions, for authorized staff only", async () => {
      // What Phase 7 will need for answer keys and solutions of papers already printed.
      type Order = { label: string; order: number[] };
      type Frozen = {
        edit: number;
        digest: string;
        sets: Order[];
        passages: Record<string, { body: Body }>;
        sections: { questions: { revisionId: string; itemId: string; passageId: string }[] }[];
      };
      const at = await place("KEYS");
      const a = await institution([at.categoryId]);
      const passageOf = async (label: string, familyId?: string) =>
        body<{ id: string; familyId: string }>(
          await qb("post", "passages", {
            categoryId: at.categoryId,
            title: "Case study",
            body: doc(label),
            ...(familyId && { familyId }),
          }).expect(201),
        );
      const v1 = await passageOf("Original passage");
      const question = (n: number, passageId?: string) =>
        mcq(at, {
          body: doc(`Original question ${n}`),
          solution: doc(`Original solution ${n}`),
          ...(passageId && { structures: ["CASE_STUDY"], passageId, passageOrder: n }),
        });
      const list = [
        await published(question(1, v1.id)),
        await published(question(2, v1.id)),
        await published(question(3)),
        await published(question(4)),
      ];
      const papers = "institution/papers";
      const { id } = body<{ id: string }>(
        await api("post", papers, a.cookie, {
          categoryId: at.categoryId,
          versionId: at.versionId,
          title: "Printed in two sets",
          subtitle: "",
          instructions: "",
          subjects: [],
          setCount: 2,
          expectedEdit: 0,
          sections: [
            {
              title: "A",
              instructions: "",
              marks: 100,
              negative: 0,
              questions: list.map((q) => ({ revisionId: q.head.id })),
            },
          ],
        }).expect(201),
      );
      const read = async () =>
        body<Frozen>(await api("get", `${papers}/${id}`, a.cookie).expect(200));
      const { edit, digest: confirmed } = await read();
      await api("post", `${papers}/${id}/finalize`, a.cookie, {
        expectedEdit: edit,
        digest: confirmed,
      }).expect(200);
      const before = await read();
      type Secret = { answer: { optionId: string }; solution: unknown };
      const secret = async (revisionId: string, cookie = owner) =>
        body<Secret>(
          await qb("get", `revisions/${revisionId}/secret`, undefined, cookie).expect(200),
        );
      const keys = new Map<string, Secret>();
      for (const q of list) keys.set(q.head.id, await secret(q.head.id));

      // The first question gets another answer, solution and passage; then two are archived.
      const v2 = await passageOf("Corrected passage", v1.familyId);
      const editing = body<Detail>(
        await qb("post", `questions/${list[0].id}/revisions`, {
          expectedEdit: list[0].edit,
        }).expect(201),
      );
      const { categoryId: _category, ...corrected } = question(1, v2.id);
      const [, second] = corrected.options;
      const changed = body<Detail>(
        await qb("put", `revisions/${editing.head.id}`, {
          ...corrected,
          body: doc("Corrected question"),
          answer: { v: 1, kind: "single", optionId: second.id },
          solution: doc("Corrected solution"),
          expectedEdit: editing.head.edit,
        }).expect(200),
      );
      const live = await publish(await approve(await submit(changed)));
      for (const q of [live, list[2]])
        await qb("post", `questions/${q.id}/archive`, { expectedEdit: q.edit }).expect(200);

      // The paper still names and shows exactly what was printed.
      const after = await read();
      expect(after).toEqual(before);
      const printed = after.sections.flatMap((s) => s.questions);
      expect(printed.map((q) => q.revisionId)).toEqual(list.map((q) => q.head.id));
      expect(printed.map((q) => q.passageId)).toEqual([v1.id, v1.id, null, null]);
      expect(JSON.stringify(after.passages[v1.id])).toContain("Original passage");
      expect(JSON.stringify(after)).not.toMatch(/Corrected|[Ss]olution|"answer"/);
      expect(JSON.stringify([after.sections, after.passages])).not.toContain("digest");
      expect(
        await db.questionUsage.findMany({
          where: { paperId: id },
          select: { revisionId: true },
        }),
      ).toHaveLength(4);

      // Staff who may read answers get the original key, by the numbers of every set.
      const reader = await staff(["question.read", "question.answers.read"]);
      expect(after.sets).toHaveLength(2);
      for (const { order } of after.sets)
        for (const number of order) {
          const { revisionId } = printed[number - 1];
          const found = await secret(revisionId, reader.cookie);
          expect(found).toEqual(keys.get(revisionId));
          expect(found.answer.optionId).toBe(list[number - 1].head.options[0]?.id);
          expect(JSON.stringify(found.solution)).toContain(`Original solution ${number}`);
        }
      expect((await secret(live.head.id)).answer.optionId).toBe(second.id);
      expect(
        await db.auditLog.count({
          where: { action: "question.answers.read", actorUserId: reader.id },
        }),
      ).toBe(8);
      const plain = await staff(["question.read"]);
      const first = `revisions/${list[0].head.id}`;
      for (const cookie of [plain.cookie, a.cookie])
        await qb("get", `${first}/secret`, undefined, cookie).expect(403);
      await api("get", `admin/question-bank/${first}/secret`).expect(401);

      // Nor can the database lose the key of a replaced or an archived question.
      await inRollback(async (sql) => {
        for (const q of [list[0], list[2]]) {
          await expectRefused(
            sql,
            "UPDATE question_secrets SET answer = NULL, solution = NULL WHERE revision_id = $1",
            /cannot change|permission denied/i,
            [q.head.id],
          );
          await expectRefused(
            sql,
            "DELETE FROM question_secrets WHERE revision_id = $1",
            /cannot change|permission denied/i,
            [q.head.id],
          );
        }
      });
    });

    it("keeps no record when the image cannot be stored", async () => {
      const category = await place("STORAGE");
      chmodSync(mediaDir, 0o500);
      try {
        const failed = await upload(category.categoryId, GIF, "image/gif");
        expect(failed.status).toBeGreaterThanOrEqual(500);
      } finally {
        chmodSync(mediaDir, 0o700);
      }
      expect(await db.mediaAsset.count({ where: { categoryId: category.categoryId } })).toBe(0);
    });
  });

  describe("Passages and case studies", () => {
    it("shares an immutable passage between questions of its category", async () => {
      const passage = body<{ id: string; familyId: string; number: number }>(
        await qb("post", "passages", {
          categoryId: neet.categoryId,
          title: "Photosynthesis " + tag(),
          body: doc("Plants convert light energy into chemical energy."),
        }).expect(201),
      );
      expect(passage.number).toBe(1);
      const revised = body<{ familyId: string; number: number }>(
        await qb("post", "passages", {
          categoryId: neet.categoryId,
          familyId: passage.familyId,
          title: "Photosynthesis (revised)",
          body: doc("Plants convert light energy into chemical energy in chloroplasts."),
        }).expect(201),
      );
      expect(revised).toMatchObject({ familyId: passage.familyId, number: 2 });
      await qb("post", "passages", {
        categoryId: jee.categoryId,
        familyId: passage.familyId,
        title: "Moved",
        body: doc("x"),
      }).expect(400);
      const live = await published(
        mcq(neet, { structures: ["PASSAGE"], passageId: passage.id, passageOrder: 1 }),
      );
      const crossPassage = await qb(
        "post",
        "questions",
        mcq(jee, { structures: ["PASSAGE"], passageId: passage.id }),
      );
      expect([400, 404, 409]).toContain(crossPassage.status);
      const licensed = await institution([neet.categoryId]);
      const preview = body<{ passage: { id: string } | null }>(
        await bank(`questions/${live.id}`, licensed.cookie).expect(200),
      );
      expect(preview.passage?.id).toBe(passage.id);
      const list = body<Page>(
        await qb("get", `passages?categoryId=${neet.categoryId}`).expect(200),
      );
      expect(list.items.map((p) => p.id)).toContain(passage.id);
      const noPassage = await create(mcq(neet, { structures: ["CASE_STUDY"] }));
      const incomplete = await qb("post", `revisions/${noPassage.head.id}/submit`, {
        expectedEdit: noPassage.head.edit,
      }).expect(409);
      expect(JSON.stringify(body(incomplete))).toContain("passage");
    });
  });

  describe("Database rules", () => {
    it("never changes or deletes a published revision, its options, key or history", async () => {
      const live = await published(mcq(neet));
      const [itemId, revisionId] = [live.id, live.head.id];
      await inRollback(async (sql) => {
        await expectRefused(
          sql,
          "UPDATE question_revisions SET difficulty = 'HARD' WHERE id = $1",
          /published|immutable|only a draft|content/i,
          [revisionId],
        );
        await expectRefused(
          sql,
          "DELETE FROM question_revisions WHERE id = $1",
          /permission denied|cannot be deleted/i,
          [revisionId],
        );
        await expectRefused(
          sql,
          "UPDATE question_options SET position = position + 10 WHERE revision_id = $1",
          /PUBLISHED|cannot change/i,
          [revisionId],
        );
        await expectRefused(
          sql,
          "DELETE FROM question_options WHERE revision_id = $1",
          /PUBLISHED|cannot change/i,
          [revisionId],
        );
        await expectRefused(
          sql,
          "UPDATE question_secrets SET solution = NULL WHERE revision_id = $1",
          /PUBLISHED|cannot change/i,
          [revisionId],
        );
        await expectRefused(
          sql,
          "UPDATE question_events SET reason = 'x' WHERE item_id = $1",
          /permission denied|immutable/i,
          [itemId],
        );
        await expectRefused(
          sql,
          "DELETE FROM question_bank_items WHERE id = $1",
          /cannot be deleted|permission denied|violates/i,
          [itemId],
        );
        await expectRefused(
          sql,
          "UPDATE question_bank_items SET category_id = $2 WHERE id = $1",
          /cannot change|immutable|violates/i,
          [itemId, jee.categoryId],
        );
        await expectRefused(
          sql,
          "UPDATE question_bank_items SET current_revision_id = NULL WHERE id = $1",
          /published/i,
          [itemId],
        );
      });
      await inRollback(async (sql) => {
        await expectRefused(sql, "TRUNCATE question_events", /permission denied|truncate/i);
      });
    });

    it("refuses cross-category placement, a second open revision and non-draft inserts", async () => {
      const q = await create(mcq(neet));
      await inRollback(async (sql) => {
        await expectRefused(
          sql,
          "UPDATE question_revisions SET syllabus_version_id = $2 WHERE id = $1",
          /foreign key|violates/i,
          [q.head.id, jee.versionId],
        );
        await expectRefused(
          sql,
          `INSERT INTO question_revisions (id, item_id, category_id, number, state, syllabus_version_id, offering_id, format, language, body, search_text, author_id, editor_id, updated_at)
           SELECT gen_random_uuid(), item_id, category_id, 2, 'DRAFT', syllabus_version_id, offering_id, format, language, body, search_text, author_id, editor_id, now()
             FROM question_revisions WHERE id = $1`,
          /question_revisions_one_open|duplicate key/i,
          [q.head.id],
        );
        await expectRefused(
          sql,
          `INSERT INTO question_revisions (id, item_id, category_id, number, state, syllabus_version_id, offering_id, format, language, body, search_text, author_id, editor_id, updated_at)
           SELECT gen_random_uuid(), item_id, category_id, 3, 'PUBLISHED', syllabus_version_id, offering_id, format, language, body, search_text, author_id, editor_id, now()
             FROM question_revisions WHERE id = $1`,
          /draft|state/i,
          [q.head.id],
        );
      });
    });

    it("requires the current revision to be published when the transaction commits", async () => {
      const q = await create(mcq(neet));
      const sql = await connectAsApp();
      try {
        await sql.query("BEGIN");
        await sql.query("UPDATE question_bank_items SET current_revision_id = $2 WHERE id = $1", [
          q.id,
          q.head.id,
        ]);
        await expect(sql.query("COMMIT")).rejects.toThrow(/published/i);
      } finally {
        await sql.end();
      }
      expect(
        (await db.questionBankItem.findUniqueOrThrow({ where: { id: q.id } })).currentRevisionId,
      ).toBeNull();
    });

    it("keeps media records immutable and bounded", async () => {
      const asset = body<{ id: string }>(await upload(neet.categoryId).expect(201)).id;
      await inRollback(async (sql) => {
        await expectRefused(
          sql,
          "UPDATE media_assets SET byte_size = 1 WHERE id = $1",
          /permission denied|immutable/i,
          [asset],
        );
      });
      const migrator = await connectAsMigrator();
      try {
        await migrator.query("BEGIN");
        await expectRefused(
          migrator,
          `INSERT INTO media_assets (id, category_id, sha256, mime_type, byte_size, width, height, storage_key, uploaded_by_id)
           VALUES (gen_random_uuid(), $1, repeat('a', 64), 'image/svg+xml', 10, 1, 1, 'x/y.svg', $2)`,
          /media_assets_values_check/,
          [neet.categoryId, ownerId],
        );
        expect(
          await scalar<number>(
            migrator,
            "SELECT count(*)::int FROM media_assets WHERE mime_type = 'image/svg+xml'",
          ),
        ).toBe(0);
      } finally {
        await migrator.query("ROLLBACK").catch(() => undefined);
        await migrator.end();
      }
    });
  });

  describe("Phase 5 review corrections", () => {
    it("lets only the Owner archive and restore; Staff with question.publish may still publish", async () => {
      const keys = [
        "question.read",
        "question.write",
        "question.answers.read",
        "question.review",
        "question.publish",
      ];
      const author = await staff(keys);
      const publisher = await staff(keys);
      const approved = await approve(
        await submit(await create(mcq(neet), author.cookie), author.cookie),
        publisher.cookie,
      );
      const live = await publish(approved, publisher.cookie);
      expect(live.head.state).toBe("PUBLISHED");
      for (const action of ["archive", "restore"])
        await qb(
          "post",
          `questions/${live.id}/${action}`,
          { expectedEdit: live.edit },
          publisher.cookie,
        ).expect(403);
      expect(
        await db.questionEvent.count({
          where: { itemId: live.id, action: { in: ["ARCHIVED", "RESTORED"] } },
        }),
      ).toBe(0);
      const audits = await db.auditLog.count({
        where: { targetId: live.id, action: "question.archived" },
      });
      const archived = body<Detail>(
        await qb("post", `questions/${live.id}/archive`, { expectedEdit: live.edit }).expect(200),
      );
      expect(
        await db.auditLog.count({ where: { targetId: live.id, action: "question.archived" } }),
      ).toBe(audits + 1);
      await qb(
        "post",
        `questions/${live.id}/restore`,
        { expectedEdit: archived.edit },
        publisher.cookie,
      ).expect(403);
      // An Owner session older than the recent-sign-in window is refused too.
      const stale = await session(ownerId);
      await age(stale);
      await qb(
        "post",
        `questions/${live.id}/restore`,
        { expectedEdit: archived.edit },
        stale,
      ).expect(401);
      const restored = body<Detail>(
        await qb("post", `questions/${live.id}/restore`, { expectedEdit: archived.edit }).expect(
          200,
        ),
      );
      expect(restored.isArchived).toBe(false);
      expect(restored.revisions.map((r) => r.state)).toEqual(["PUBLISHED"]);
    });

    it("creates, edits, validates and publishes all six formats with rich content, images and math", async () => {
      const at = await place("FORMATS");
      const licensed = await institution([at.categoryId]);
      const stemImage = await uploadVariant(at.categoryId, "stem");
      const graphImages = [
        await uploadVariant(at.categoryId, "g1"),
        await uploadVariant(at.categoryId, "g2"),
        await uploadVariant(at.categoryId, "g3"),
      ];
      const solutionImage = await uploadVariant(at.categoryId, "solution-only");
      const guideImage = await uploadVariant(at.categoryId, "guide-only");
      const solution = rich("SECRET-WORKING", solutionImage);
      const [a, b, c, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const [l1, l2, r1, r2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const cases: { name: string; payload: Body; answer: Body }[] = [
        {
          name: "assertion-reason (single correct)",
          payload: {
            format: "SINGLE",
            structures: ["ASSERTION_REASON"],
            body: {
              v: 1,
              blocks: [
                paragraph(
                  text("Assertion (A): "),
                  { kind: "math", latex: "v = u + at" },
                  text(" holds for uniform acceleration."),
                ),
                paragraph(text("Reason (R): acceleration is the rate of change of velocity.")),
              ],
            },
            options: [
              { id: a, body: doc("Both A and R are true and R explains A.") },
              { id: b, body: doc("Both A and R are true but R does not explain A.") },
              { id: c, body: doc("A is true but R is false.") },
              { id: d, body: doc("A is false but R is true.") },
            ],
          },
          answer: { v: 1, kind: "single", optionId: a },
        },
        {
          name: "statements (multiple correct)",
          payload: {
            format: "MULTIPLE",
            structures: ["STATEMENT"],
            body: {
              v: 1,
              blocks: [
                paragraph(text("Which are true?")),
                { kind: "list", ordered: true, items: [[text("I")], [text("II")]] },
              ],
            },
            options: choices([a, b, c]),
          },
          answer: { v: 1, kind: "multiple", optionIds: [a, c] },
        },
        {
          name: "graph-based options (single correct)",
          payload: {
            format: "SINGLE",
            structures: ["GRAPH"],
            body: rich("Which graph shows uniform motion?"),
            options: choices([a, b, c], (i) => graphImages[i] ?? ""),
          },
          answer: { v: 1, kind: "single", optionId: b },
        },
        {
          name: "diagram (numerical)",
          payload: {
            format: "NUMERICAL",
            structures: ["DIAGRAM"],
            body: rich("Find the resistance in the circuit.", stemImage),
            options: [],
          },
          answer: { v: 1, kind: "numerical", value: "12.5", tolerance: "0.1", unit: "Ω" },
        },
        {
          name: "fill in the blank with chemistry",
          payload: {
            format: "BLANK",
            body: {
              v: 1,
              blocks: [
                paragraph(
                  { kind: "math", latex: "\\ce{2H2 + O2 -> 2H2O}" },
                  text(" releases "),
                  { kind: "blank", id: "b1" },
                  text(" energy."),
                ),
              ],
            },
            options: [],
          },
          answer: { v: 1, kind: "blank", blanks: { b1: ["heat", "thermal"] } },
        },
        {
          name: "matching table",
          payload: {
            format: "MATCH",
            body: {
              v: 1,
              blocks: [
                paragraph(text("Match the quantities.")),
                {
                  kind: "table",
                  header: true,
                  rows: [
                    [[text("Column I")], [text("Column II")]],
                    [[{ kind: "math", latex: "F" }], [text("newton")]],
                  ],
                },
              ],
            },
            options: [],
            left: [
              { id: l1, body: rich("Force") },
              { id: l2, body: rich("Energy") },
            ],
            right: [
              { id: r1, body: doc("joule") },
              { id: r2, body: doc("newton") },
            ],
          },
          answer: { v: 1, kind: "match", pairs: { [l1]: r2, [l2]: r1 } },
        },
        {
          name: "descriptive with a marking guide",
          payload: { format: "DESCRIPTIVE", body: rich("Derive the lens formula."), options: [] },
          answer: { v: 1, kind: "descriptive", guide: rich("SECRET-GUIDE", guideImage) },
        },
      ];
      for (const { name, payload, answer } of cases) {
        const full = { ...mcq(at), sources: [], ...payload, answer, solution };
        const draft = await create(full);
        // Editing the draft keeps every part; an invalid edit is refused with field errors.
        const { categoryId: _c, ...editable } = full;
        const bad = await qb("put", `revisions/${draft.head.id}`, {
          ...editable,
          difficulty: "EXTREME",
          expectedEdit: draft.head.edit,
        }).expect(400);
        expect(JSON.stringify(bad.body), name).toContain("difficulty");
        const edited = body<Detail>(
          await qb("put", `revisions/${draft.head.id}`, {
            ...editable,
            difficulty: "HARD",
            expectedEdit: draft.head.edit,
          }).expect(200),
        );
        const live = await publish(await approve(await submit(edited)));
        expect(live.head.state, name).toBe("PUBLISHED");
        const secret = body<{ answer: Body; solution: Body }>(
          await qb("get", `revisions/${live.head.id}/secret`).expect(200),
        );
        expect(secret.answer, name).toEqual(answer);
        expect(secret.solution, name).toEqual(solution);
        // The institution sees the same structured content, and never the key.
        const seen = await bank(`questions/${live.id}`, licensed.cookie).expect(200);
        const shown = body<{ body: Body; difficulty: string; options: { body: Body }[] }>(seen);
        expect(shown.body, name).toEqual(payload.body);
        expect(shown.difficulty, name).toBe("HARD");
        expect(JSON.stringify(seen.body), name).not.toMatch(/SECRET-|"answer"|"solution"|"guide"/);
      }
      // Prompt and option images are served to the institution; solution and guide images never are.
      for (const id of [stemImage, ...graphImages])
        await bank(`media/${id}`, licensed.cookie).expect(200);
      for (const id of [solutionImage, guideImage])
        await bank(`media/${id}`, licensed.cookie).expect(404);
      const reader = await staff(["question.read"]);
      for (const id of [solutionImage, guideImage])
        await qb("get", `media/${id}`, undefined, reader.cookie).expect(404);
      // Words that appear only in a solution or marking guide are not searchable.
      for (const word of ["SECRET-WORKING", "SECRET-GUIDE"])
        expect(
          body<Page>(
            await bank(`questions?q=${encodeURIComponent(word)}`, licensed.cookie).expect(200),
          ).total,
          word,
        ).toBe(0);
    });

    it("versions shared passages, pins published questions to their version and lists the question group", async () => {
      const at = await place("PASSAGES");
      const licensed = await institution([at.categoryId]);
      const figure = await uploadVariant(at.categoryId, "passage-figure");
      const v1 = body<{ id: string; familyId: string }>(
        await qb("post", "passages", {
          categoryId: at.categoryId,
          title: "Case study " + tag(),
          body: rich("Original passage text", figure),
        }).expect(201),
      );
      const first = await published(
        mcq(at, { structures: ["CASE_STUDY"], passageId: v1.id, passageOrder: 1 }),
      );
      const second = await published(
        mcq(at, { structures: ["CASE_STUDY"], passageId: v1.id, passageOrder: 2 }),
      );
      const v2 = body<{ id: string; number: number }>(
        await qb("post", "passages", {
          categoryId: at.categoryId,
          familyId: v1.familyId,
          title: "Case study (corrected)",
          body: rich("Corrected passage text", figure),
        }).expect(201),
      );
      expect(v2.number).toBe(2);
      // Publishing a new passage version changes no published question.
      for (const q of [first, second]) {
        const seen = body<{ passage: { id: string; body: Body } }>(
          await bank(`questions/${q.id}`, licensed.cookie).expect(200),
        );
        expect(seen.passage.id).toBe(v1.id);
        expect(JSON.stringify(seen.passage.body)).toContain("Original passage text");
      }
      await bank(`media/${figure}`, licensed.cookie).expect(200);
      // The first question adopts the correction through its own new, reviewed revision.
      const editing = body<Detail>(
        await qb("post", `questions/${first.id}/revisions`, { expectedEdit: first.edit }).expect(
          201,
        ),
      );
      const { categoryId: _c, ...stored } = mcq(at, {
        structures: ["CASE_STUDY"],
        passageId: v2.id,
        passageOrder: 1,
      });
      const repinned = body<Detail>(
        await qb("put", `revisions/${editing.head.id}`, {
          ...stored,
          answer: undefined,
          solution: undefined,
          options: editing.head.options.map((o, i) => ({ id: o.id, body: doc("Option " + i) })),
          expectedEdit: editing.head.edit,
        }).expect(200),
      );
      // Until it is published, institutions still see the original passage.
      expect(
        body<{ passage: { id: string } }>(
          await bank(`questions/${first.id}`, licensed.cookie).expect(200),
        ).passage.id,
      ).toBe(v1.id);
      await publish(await approve(await submit(repinned)));
      expect(
        body<{ passage: { id: string } }>(
          await bank(`questions/${first.id}`, licensed.cookie).expect(200),
        ).passage.id,
      ).toBe(v2.id);
      expect(
        body<{ passage: { id: string } }>(
          await bank(`questions/${second.id}`, licensed.cookie).expect(200),
        ).passage.id,
      ).toBe(v1.id);
      // The historical revision still names the original version.
      expect(
        body<{ passage: { id: string } }>(await qb("get", `revisions/${first.head.id}`).expect(200))
          .passage.id,
      ).toBe(v1.id);
      // The group: both versions, and each question with the version and order it uses.
      const group = body<{
        versions: { id: string; number: number }[];
        questions: {
          itemId: string;
          state: string;
          passageVersion: number;
          passageOrder: number | null;
        }[];
      }>(await qb("get", `passages/${v1.id}`).expect(200));
      expect(group.versions.map((v) => v.number)).toEqual([1, 2]);
      expect(
        group.questions.map((q) => [q.itemId, q.state, q.passageVersion, q.passageOrder]),
      ).toEqual([
        [first.id, "PUBLISHED", 2, 1],
        [second.id, "PUBLISHED", 1, 2],
      ]);
      // A passage itself never changes.
      await inRollback(async (sql) => {
        await expectRefused(
          sql,
          "UPDATE question_passages SET title = 'Changed' WHERE id = $1",
          /permission denied|immutable|cannot change/i,
          [v1.id],
        );
      });
    });

    it("keeps answers, solutions and history away from institutions on every route", async () => {
      const licensed = await institution([neet.categoryId]);
      const live = await published(mcq(neet, { body: doc("Confidential check " + tag()) }));
      const editing = body<Detail>(
        await qb("post", `questions/${live.id}/revisions`, { expectedEdit: live.edit }).expect(201),
      );
      // Administrative routes, including history, keys and passages, are closed to institutions.
      for (const path of [
        `questions/${live.id}`,
        `revisions/${live.head.id}`,
        `revisions/${live.head.id}/secret`,
        `revisions/${editing.head.id}`,
        "passages",
      ])
        await qb("get", path, undefined, licensed.cookie).expect(403);
      // The browser has no route by revision: neither the published nor the draft revision id resolves.
      for (const id of [live.head.id, editing.head.id])
        await bank(`questions/${id}`, licensed.cookie).expect(404);
      const listed = await bank(
        `questions?q=${encodeURIComponent("Confidential check")}`,
        licensed.cookie,
      ).expect(200);
      for (const response of [
        listed,
        await bank(`questions/${live.id}`, licensed.cookie).expect(200),
        await bank("facets", licensed.cookie).expect(200),
      ])
        expect(JSON.stringify(response.body)).not.toMatch(
          /SECRET-SOLUTION|"answer"|"solution"|"hasSecret"|"digest"/,
        );
      // A Staff member without answer access, or with a stale sign-in, cannot reach the key or publish.
      const reader = await staff(["question.read", "question.publish"]);
      await qb("get", `revisions/${live.head.id}/secret`, undefined, reader.cookie).expect(403);
      const approved = await approve(await submit(await create(mcq(neet))));
      await age(reader.cookie);
      await qb(
        "post",
        `revisions/${approved.head.id}/publish`,
        { expectedEdit: approved.head.edit },
        reader.cookie,
      ).expect(401);
    });
  });
});
