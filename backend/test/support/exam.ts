// Fixtures shared by the suites about papers and blueprints: accounts and sessions, a
// category with an active edition, and published questions. Synthetic data only.
import { randomInt, randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { PrismaService } from "../../src/database/prisma.service.js";
import type { Prisma } from "../../src/generated/prisma/client.js";
import { digest, randomProof } from "../../src/identity/security.js";
import { createTestApp, testConfig } from "../../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "../setup/integration-env.js";

export const origin = "http://localhost:3100";
export type Json = Record<string, unknown>;
export type Chapter = { id: string; topicId: string };
export type Place = {
  categoryId: string;
  versionId: string;
  offerings: { id: string; chapters: Chapter[] }[];
};
export type Spec = {
  chapter?: Chapter;
  offeringId?: string;
  format?: string;
  difficulty?: string;
  language?: string;
  structures?: string[];
  passage?: { id: string; order: number };
  pyqKeys?: string[];
  sourceKinds?: string[];
  /** Instead of the synthetic English ones. */
  text?: string;
  solution?: string;
  answer?: Json;
  /** A formula instead of the text, and instead of the solution. */
  latex?: string;
  solutionLatex?: string;
};
/** One paragraph of text, or one formula. */
const content = (text: string, latex?: string) => ({
  v: 1,
  blocks: [
    latex === undefined
      ? { kind: "paragraph", children: [{ kind: "text", text }] }
      : { kind: "math", latex },
  ],
});
export const tag = () => randomUUID().slice(0, 8);
// The assertions that follow check each response; the type only names what they read.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters
export const body = <T>(response: { body: unknown }) => response.body as T;

export const many = (n: number, spec: Spec = {}) => Array.from({ length: n }, () => spec);
/** Registers the suite's hooks and returns its helpers. Use them inside tests only. */
export function examFixture(settings: NodeJS.ProcessEnv = {}) {
  let app: NestExpressApplication;
  let db: PrismaService;
  let ownerId: string;
  let owner: string;
  const staffIds: string[] = [];

  function api(
    method: "get" | "post" | "put" | "patch",
    path: string,
    cookie?: string,
    payload?: Json,
  ) {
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
  async function account(role: "OWNER" | "STAFF" | "INSTITUTION") {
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
  /** Staff holding exactly these permission keys. */
  async function staff(allow: string[], deny: string[] = []) {
    const { id } = await account("STAFF");
    staffIds.push(id);
    for (const [keys, effect] of [
      [allow, "ALLOW"],
      [deny, "DENY"],
    ] as const)
      for (const key of keys)
        await db.userPermission.create({
          data: { user: { connect: { id } }, permission: { connect: { key } }, effect },
        });
    return { id, cookie: await session(id, true) };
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
      text: s.text,
      solution: s.solution ?? "SECRET-SOLUTION",
      answer: s.answer,
      latex: s.latex,
      solutionLatex: s.solutionLatex,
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
          body: content(r.text ?? "Explain " + r.id, r.latex),
          searchText: r.text ?? "Explain " + r.id,
          authorId: ownerId,
          editorId: ownerId,
        })),
      });
      await tx.questionSecret.createMany({
        data: rows.map((r) => ({
          revisionId: r.id,
          answer: r.answer as Prisma.InputJsonValue | undefined,
          solution: content(r.solution, r.solutionLatex),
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
  type Pinned = { revisionId: string; itemId: string };
  /** Publishes a successor of a question, as the publication workflow does. */
  async function supersede(q: Pinned) {
    const id = randomUUID();
    const now = new Date();
    await db.$transaction(async (tx) => {
      const { id: _id, ...row } = await tx.questionRevision.findUniqueOrThrow({
        where: { id: q.revisionId },
      });
      await tx.questionRevision.create({
        data: {
          ...row,
          body: { v: 1, blocks: [] },
          id,
          number: row.number + 1,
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
        where: { id },
        data: { state: "IN_REVIEW", digest: "b".repeat(64), submittedAt: now },
      });
      await tx.questionRevision.update({
        where: { id },
        data: { state: "APPROVED", approvedById: ownerId, approvedAt: now },
      });
      await tx.questionRevision.update({
        where: { id: q.revisionId },
        data: { state: "SUPERSEDED" },
      });
      await tx.questionRevision.update({
        where: { id },
        data: { state: "PUBLISHED", publishedById: ownerId, publishedAt: now },
      });
      await tx.questionBankItem.update({
        where: { id: q.itemId },
        data: { currentRevisionId: id, headRevisionId: id },
      });
      await tx.questionSearch.update({ where: { itemId: q.itemId }, data: { revisionId: id } });
    });
    return id;
  }
  /** Archives a question, as the workflow does. */
  const withdraw = (q: Pinned) =>
    db.$transaction([
      db.questionBankItem.update({
        where: { id: q.itemId },
        data: { isArchived: true, archivedAt: new Date() },
      }),
      db.questionSearch.delete({ where: { itemId: q.itemId } }),
    ]);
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

  beforeAll(async () => {
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "c".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
      ...settings,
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
    // Other suites bootstrap the first Owner in this disposable database, and list Staff.
    if (ownerId)
      await db.userRole.deleteMany({ where: { userId: { in: [ownerId, ...staffIds] } } });
    await app?.close();
  });

  return {
    current: () => ({ app, db, owner, ownerId }),
    api,
    session,
    account,
    staff,
    institution,
    cancel,
    revoke,
    made,
    place,
    questions,
    passage,
    shared,
    supersede,
    withdraw,
  };
}
