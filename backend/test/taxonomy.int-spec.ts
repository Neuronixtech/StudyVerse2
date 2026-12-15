// Phase 4 academic taxonomy over HTTP and PostgreSQL: authorization (Owner, Staff with
// and without taxonomy.manage, DENY, revocation, learners, anonymous), the hierarchy
// from category to topic, edition lifecycle, validation, audit and concurrency.
// Synthetic fixtures only; every name is unique to its test.
import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { digest, keyed, randomProof } from "../src/identity/security.js";
import { Sessions } from "../src/identity/session.service.js";
import { TaxonomySelectors } from "../src/taxonomy/selectors.service.js";
import { createTestApp, testConfig } from "../src/testing/create-test-app.js";
import { TEST_DATABASE_URL } from "./setup/integration-env.js";

const origin = "http://localhost:3100";
type Method = "get" | "post" | "patch" | "put" | "delete";
type Body = Record<string, unknown>;

const tag = () => randomUUID().slice(0, 8).toUpperCase();
// The assertions that follow check each response; the type only names what they read.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters
const body = <T = Body>(response: { body: unknown }) => response.body as T;

describe("Academic taxonomy API", () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let ownerId: string;
  let owner: string;

  async function session(userId: string, administrative = true) {
    return "studyverse_session=" + (await token(userId, administrative));
  }
  async function token(userId: string, administrative = true) {
    const proof = randomProof();
    await db.userSession.create({
      data: {
        userId,
        tokenHash: digest(proof),
        administrative,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    return proof;
  }
  async function user(role?: "OWNER" | "STAFF") {
    const email = randomUUID() + "@example.test";
    const created = await db.user.create({
      data: {
        email,
        normalizedEmail: email,
        displayName: "Fixture",
        emailVerifiedAt: new Date(),
        ...(role ? { roles: { create: { role: { connect: { key: role } } } } } : {}),
      },
    });
    return created.id;
  }
  async function override(userId: string, key: string, effect: "ALLOW" | "DENY") {
    await db.userPermission.create({
      data: { user: { connect: { id: userId } }, permission: { connect: { key } }, effect },
    });
  }
  function api(method: Method, path: string, cookie?: string, payload?: Body) {
    const url = "/api/v1/" + path;
    const agent = request(app.getHttpServer());
    let call = agent[method](url);
    if (cookie) call = call.set("Cookie", cookie);
    if (method !== "get") call = call.set("Origin", origin).set("X-StudyVerse-Request", "1");
    return payload ? call.send(payload) : call;
  }
  const admin = (method: Method, path: string, cookie: string, payload?: Body) =>
    api(method, "admin/taxonomy/" + path, cookie, payload);
  const auditCount = (targetId: string) => db.auditLog.count({ where: { targetId } });

  /** A complete, activatable draft: category, board, level, programme, syllabus, one
   * subject with one chapter and one topic. */
  async function hierarchy(cookie = owner) {
    const t = tag();
    const category = body<{ id: string }>(
      await admin("post", "categories", cookie, {
        name: "Category " + t,
        slug: "category-" + t.toLowerCase(),
      }).expect(201),
    );
    const board = body<{ id: string }>(
      await admin("post", "boards", cookie, { code: "B" + t, name: "Board " + t }).expect(201),
    );
    const level = body<{ id: string }>(
      await admin("post", "levels", cookie, { code: "L" + t, name: "Level " + t }).expect(201),
    );
    const subject = body<{ id: string; edit: number }>(
      await admin("post", "subjects", cookie, {
        name: "Subject " + t,
        slug: "subject-" + t.toLowerCase(),
      }).expect(201),
    );
    const programme = body<{ id: string }>(
      await admin("post", "programmes", cookie, {
        categoryId: category.id,
        boardId: board.id,
        levelId: level.id,
      }).expect(201),
    );
    const syllabus = body<{ id: string }>(
      await admin("post", "syllabi", cookie, {
        programmeId: programme.id,
        academicYear: "2026-27",
        name: "Syllabus " + t,
      }).expect(201),
    );
    const version = body<{ id: string; edit: number; edition: number }>(
      await admin("post", `syllabi/${syllabus.id}/versions`, cookie, {}).expect(201),
    );
    const offering = body<{ id: string }>(
      await admin("post", `versions/${version.id}/offerings`, cookie, {
        subjectId: subject.id,
      }).expect(201),
    );
    const chapter = body<{ id: string }>(
      await admin("post", `offerings/${offering.id}/chapters`, cookie, {
        code: "ch-1",
        name: "Kinematics",
      }).expect(201),
    );
    const topic = body<{ id: string }>(
      await admin("post", `chapters/${chapter.id}/topics`, cookie, {
        code: "T1",
        name: "Motion in a straight line",
      }).expect(201),
    );
    return {
      t,
      category,
      board,
      level,
      subject,
      programme,
      syllabus,
      version,
      offering,
      chapter,
      topic,
    };
  }

  /** A course, a test and a bookstore product that use the category and subject. */
  async function crossModule(categoryId: string, subjectId: string) {
    const t = tag().toLowerCase();
    const course = await db.course.create({
      data: {
        title: "Course " + t,
        slug: "course-" + t,
        status: "PUBLISHED",
        publishedAt: new Date(),
        examCategories: { create: { examCategoryId: categoryId } },
        subjects: { create: { subjectId } },
      },
    });
    const test = await db.test.create({
      data: {
        title: "Test " + t,
        slug: "test-" + t,
        kind: "FULL",
        examCategories: { create: { examCategoryId: categoryId } },
        subjects: { create: { subjectId } },
      },
    });
    const product = await db.product.create({
      data: {
        sku: "SKU-" + t,
        slug: "product-" + t,
        title: "Product " + t,
        mrpPaise: 10_000n,
        sellingPricePaise: 9_000n,
        examCategoryId: categoryId,
        subjectId,
      },
    });
    return { course, test, product };
  }
  async function shared() {
    const t = tag();
    const category = body<{ id: string; edit: number; name: string }>(
      await admin("post", "categories", owner, {
        name: "Shared " + t,
        slug: "shared-" + t.toLowerCase(),
      }).expect(201),
    );
    const subject = body<{ id: string; edit: number; name: string }>(
      await admin("post", "subjects", owner, {
        name: "Shared subject " + t,
        slug: "shared-subject-" + t.toLowerCase(),
      }).expect(201),
    );
    return { t, category, subject };
  }

  beforeAll(async () => {
    const config = testConfig({
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_PUBLIC_ORIGIN: origin,
      AUTH_AUDIT_KEY: "b".repeat(64),
      AUTH_SMTP_URL: "smtp://localhost:1",
      AUTH_MAIL_FROM: "fixture@example.test",
      AUTH_TERMS_VERSION: "test",
    });
    app = await createTestApp({ imports: [AppModule.forRoot(config)] }, config);
    db = app.get(PrismaService);
    ownerId = await user("OWNER");
    owner = await session(ownerId);
  });
  beforeEach(async () => {
    // Each test starts with empty quotas; the shared database keeps rate buckets.
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  });
  afterAll(async () => {
    // Other suites bootstrap the first Owner in this disposable database.
    if (ownerId) await db.userRole.deleteMany({ where: { userId: ownerId } });
    await app.close();
  });

  describe("authorization", () => {
    it("refuses anonymous requests and learners", async () => {
      await admin("get", "boards", "").expect(401);
      await api("get", "taxonomy/paths").expect(401);
      // A learner session is not administrative, even with a learner account in good standing.
      const learner = await session(await user(), false);
      await admin("get", "boards", learner).expect(403);
      const code = "L" + tag();
      await admin("post", "boards", learner, { code, name: "Nope" }).expect(403);
      expect(await db.board.count({ where: { code } })).toBe(0);
      await api("get", "taxonomy/paths", learner).expect(403);
    });

    it("refuses Staff without taxonomy.manage: the Staff role grants nothing by default", async () => {
      const staff = await session(await user("STAFF"));
      await admin("get", "boards", staff).expect(403);
      const code = "S" + tag();
      await admin("post", "boards", staff, { code, name: "Board " + code }).expect(403);
      expect(await db.board.count({ where: { code } })).toBe(0);
      await api("get", "taxonomy/paths", staff).expect(403);
    });

    it("lets Staff with taxonomy.manage manage, and an explicit DENY wins over a role grant", async () => {
      const member = await user("STAFF");
      await override(member, "taxonomy.manage", "ALLOW");
      const staff = await session(member);
      const created = await admin("post", "boards", staff, {
        code: "A" + tag(),
        name: "Allowed " + tag(),
      }).expect(201);
      const id = body<{ id: string }>(created).id;
      const entry = await db.auditLog.findFirstOrThrow({ where: { targetId: id } });
      expect(entry).toMatchObject({ actorUserId: member, action: "taxonomy.board.create" });

      const denied = await user("STAFF");
      const role = await db.role.create({
        data: {
          key: "fixture-" + randomUUID(),
          name: "Taxonomy role",
          permissions: { create: { permission: { connect: { key: "taxonomy.manage" } } } },
        },
      });
      await db.userRole.create({ data: { userId: denied, roleId: role.id } });
      await override(denied, "taxonomy.manage", "DENY");
      const deniedCookie = await session(denied);
      await admin("get", "boards", deniedCookie).expect(403);
      await admin("post", "boards", deniedCookie, { code: "D" + tag(), name: "Denied" }).expect(
        403,
      );
    });

    it("stops a Staff member's next change once the grant is revoked", async () => {
      const member = await user("STAFF");
      await override(member, "taxonomy.manage", "ALLOW");
      const staff = await session(member);
      const board = body<{ id: string; edit: number }>(
        await admin("post", "boards", staff, {
          code: "R" + tag(),
          name: "Revoked " + tag(),
        }).expect(201),
      );
      await db.userPermission.deleteMany({ where: { userId: member } });
      await db.user.update({
        where: { id: member },
        data: { permissionRevision: { increment: 1 } },
      });
      await admin("patch", `boards/${board.id}`, staff, {
        expectedEdit: board.edit,
        name: "Renamed after revocation",
      }).expect(403);
      expect((await db.board.findUniqueOrThrow({ where: { id: board.id } })).name).not.toBe(
        "Renamed after revocation",
      );
      expect(await auditCount(board.id)).toBe(1);
    });

    it("gives question.read holders the read-only selectors but not management", async () => {
      const { category, version } = await hierarchy();
      await admin("post", `versions/${version.id}/activate`, owner, { expectedEdit: 0 }).expect(
        200,
      );
      const member = await user("STAFF");
      await override(member, "question.read", "ALLOW");
      const reader = await session(member);
      await admin("get", "boards", reader).expect(403);
      const paths = body<{ items: { versionId: string }[] }>(
        await api("get", `taxonomy/paths?categoryId=${category.id}`, reader).expect(200),
      );
      expect(paths.items.map((p) => p.versionId)).toEqual([version.id]);
      await api("get", `taxonomy/versions/${version.id}/offerings`, reader).expect(200);
    });
  });

  describe("hierarchy and lifecycle", () => {
    it("builds, activates, seals and clones an edition, preserving history", async () => {
      const h = await hierarchy();
      const draft = body<{ state: string; offerings: { chapterCount: number }[] }>(
        await admin("get", `versions/${h.version.id}`, owner).expect(200),
      );
      expect(draft).toMatchObject({ state: "DRAFT", edition: 1, offerings: [{ chapterCount: 1 }] });

      // Drafts are never offered to selectors.
      await api("get", `taxonomy/versions/${h.version.id}/offerings`, owner).expect(404);

      const active = body<{ state: string; edit: number; labels: Body }>(
        await admin("post", `versions/${h.version.id}/activate`, owner, { expectedEdit: 0 }).expect(
          200,
        ),
      );
      expect(active.state).toBe("ACTIVE");
      expect(active.labels).toMatchObject({
        category: { id: h.category.id, name: "Category " + h.t },
        board: { id: h.board.id },
        level: { id: h.level.id },
        offerings: [{ id: h.offering.id, subject: { name: "Subject " + h.t } }],
      });

      // Sealed: content cannot change after activation, in the API or the database.
      const sealed = await admin("post", `offerings/${h.offering.id}/chapters`, owner, {
        code: "CH-2",
        name: "Late",
      }).expect(409);
      expect(sealed.body).toMatchObject({ code: "syllabus_sealed" });
      await admin("delete", `topics/${h.topic.id}`, owner, { expectedEdit: 0 }).expect(409);

      // Selectors offer the published path down to topics.
      const chapters = body<{ id: string; code: string }[]>(
        await api("get", `taxonomy/offerings/${h.offering.id}/chapters`, owner).expect(200),
      );
      expect(chapters).toEqual([{ id: h.chapter.id, code: "CH-1", name: "Kinematics" }]);
      const topics = body<{ id: string }[]>(
        await api("get", `taxonomy/chapters/${h.chapter.id}/topics`, owner).expect(200),
      );
      expect(topics.map((topic) => topic.id)).toEqual([h.topic.id]);

      // Renaming the category later does not rewrite the published labels.
      const category = await db.examCategory.findUniqueOrThrow({ where: { id: h.category.id } });
      await admin("patch", `categories/${h.category.id}`, owner, {
        expectedEdit: category.edit,
        name: "Renamed " + h.t,
      }).expect(200);

      // A second edition cloned from the first: same structure, new IDs.
      const next = body<{ id: string; edition: number; offerings: { id: string }[] }>(
        await admin("post", `syllabi/${h.syllabus.id}/versions`, owner, {
          cloneFromVersionId: h.version.id,
        }).expect(201),
      );
      expect(next.edition).toBe(2);
      expect(next.offerings).toHaveLength(1);
      expect(next.offerings[0]?.id).not.toBe(h.offering.id);
      const outline = body<{ chapters: { id: string; code: string; topics: { id: string }[] }[] }>(
        await admin("get", `offerings/${next.offerings[0]?.id}/outline`, owner).expect(200),
      );
      expect(outline.chapters[0]?.code).toBe("CH-1");
      expect(outline.chapters[0]?.id).not.toBe(h.chapter.id);
      expect(outline.chapters[0]?.topics[0]?.id).not.toBe(h.topic.id);

      // Only one draft per syllabus.
      const second = await admin("post", `syllabi/${h.syllabus.id}/versions`, owner, {}).expect(
        409,
      );
      expect(second.body).toMatchObject({ code: "duplicate" });

      // Activating edition 2 retires edition 1 atomically.
      await admin("post", `versions/${next.id}/activate`, owner, { expectedEdit: 0 }).expect(200);
      const first = body<{ state: string; labels: { category: { name: string } } }>(
        await admin("get", `versions/${h.version.id}`, owner).expect(200),
      );
      expect(first.state).toBe("RETIRED");
      expect(first.labels.category.name).toBe("Category " + h.t);
      const syllabus = body<{ versions: { edition: number; state: string }[] }>(
        await admin("get", `syllabi/${h.syllabus.id}`, owner).expect(200),
      );
      expect(syllabus.versions.map((v) => [v.edition, v.state])).toEqual([
        [2, "ACTIVE"],
        [1, "RETIRED"],
      ]);
      // Retired editions stay readable through selectors for historical placements.
      await api("get", `taxonomy/versions/${h.version.id}/offerings`, owner).expect(200);

      const actions = await db.auditLog.findMany({
        where: { targetId: { in: [h.version.id, next.id] } },
        orderBy: { createdAt: "asc" },
        select: { action: true },
      });
      expect(actions.map((a) => a.action)).toEqual([
        "taxonomy.version.create",
        "taxonomy.version.activate",
        "taxonomy.version.create",
        "taxonomy.version.retire",
        "taxonomy.version.activate",
      ]);
    });

    it("allows board-independent and level-independent programmes, once each", async () => {
      const t = tag();
      const category = body<{ id: string }>(
        await admin("post", "categories", owner, {
          name: "Comp " + t,
          slug: "comp-" + t.toLowerCase(),
        }).expect(201),
      );
      await admin("post", "programmes", owner, { categoryId: category.id }).expect(201);
      const again = await admin("post", "programmes", owner, { categoryId: category.id }).expect(
        409,
      );
      expect(again.body).toMatchObject({ code: "duplicate" });
      const level = body<{ id: string }>(
        await admin("post", "levels", owner, { code: "X" + t, name: "Dropper " + t }).expect(201),
      );
      await admin("post", "programmes", owner, {
        categoryId: category.id,
        levelId: level.id,
      }).expect(201);
      const listed = body<{
        total: number;
        items: { board: null; level: { id: string } | null }[];
      }>(await admin("get", `programmes?categoryId=${category.id}`, owner).expect(200));
      expect(listed.total).toBe(2);
      expect(listed.items.every((item) => item.board === null)).toBe(true);
    });

    it("reorders siblings only from the complete current list", async () => {
      const h = await hierarchy();
      const second = body<{ id: string }>(
        await admin("post", `offerings/${h.offering.id}/chapters`, owner, {
          code: "CH-2",
          name: "Laws of motion",
        }).expect(201),
      );
      const reordered = body<{ id: string; position: number }[]>(
        await admin("put", `offerings/${h.offering.id}/chapters/order`, owner, {
          ids: [second.id, h.chapter.id],
        }).expect(200),
      );
      expect(reordered.map((c) => c.id)).toEqual([second.id, h.chapter.id]);
      const partial = await admin("put", `offerings/${h.offering.id}/chapters/order`, owner, {
        ids: [second.id],
      }).expect(409);
      expect(partial.body).toMatchObject({ code: "invalid_order" });
    });

    it("deletes draft content explicitly with its children", async () => {
      const h = await hierarchy();
      await admin("delete", `offerings/${h.offering.id}`, owner, { expectedEdit: 0 }).expect(204);
      expect(await db.topic.count({ where: { id: h.topic.id } })).toBe(0);
      expect(await db.chapter.count({ where: { id: h.chapter.id } })).toBe(0);
      const entry = await db.auditLog.findFirstOrThrow({
        where: { targetId: h.offering.id, action: "taxonomy.offering.delete" },
      });
      expect(entry.metadata).toMatchObject({ chapters: 1, topics: 1 });
    });

    it("searches chapters and topics of an edition", async () => {
      const h = await hierarchy();
      const hits = body<{ kind: string; id: string; path: string }[]>(
        await admin("get", `versions/${h.version.id}/search?q=straight`, owner).expect(200),
      );
      expect(hits).toEqual([
        expect.objectContaining({
          kind: "topic",
          id: h.topic.id,
          path: `Subject ${h.t} › Kinematics`,
        }),
      ]);
    });
  });

  describe("validation", () => {
    it("rejects malformed input with field errors and unknown fields", async () => {
      const bad = await admin("post", "boards", owner, { code: "bad code!", name: "" }).expect(400);
      expect(JSON.stringify(bad.body)).toMatch(/code/);
      await admin("post", "boards", owner, { code: "OK" + tag(), name: "Fine", extra: 1 }).expect(
        400,
      );
      await admin("post", "syllabi", owner, {
        programmeId: randomUUID(),
        academicYear: "26-27",
        name: "Bad year",
      }).expect(400);
      await admin("get", "boards?limit=1000", owner).expect(400);
      await admin("get", "versions/not-a-uuid", owner).expect(400);
      await admin("get", `versions/${randomUUID()}`, owner).expect(404);
    });

    it("rejects duplicates case-insensitively", async () => {
      const t = tag();
      await admin("post", "boards", owner, { code: "DUP" + t, name: "Dup board " + t }).expect(201);
      const code = await admin("post", "boards", owner, {
        code: "dup" + t,
        name: "Other " + t,
      }).expect(409);
      expect(code.body).toMatchObject({ code: "duplicate" });
      const name = await admin("post", "boards", owner, {
        code: "OTHER" + t,
        name: "DUP BOARD " + t,
      }).expect(409);
      expect(name.body).toMatchObject({ code: "duplicate" });
    });

    it("refuses stale edits with edit_conflict", async () => {
      const board = body<{ id: string }>(
        await admin("post", "boards", owner, { code: "E" + tag(), name: "Edit " + tag() }).expect(
          201,
        ),
      );
      await admin("patch", `boards/${board.id}`, owner, {
        expectedEdit: 0,
        name: "First " + tag(),
      }).expect(200);
      const stale = await admin("patch", `boards/${board.id}`, owner, {
        expectedEdit: 0,
        name: "Second " + tag(),
      }).expect(409);
      expect(stale.body).toMatchObject({ code: "edit_conflict" });
    });

    it("refuses archived references, and archiving entries still in use", async () => {
      const t = tag();
      const category = body<{ id: string; edit: number }>(
        await admin("post", "categories", owner, {
          name: "Arch " + t,
          slug: "arch-" + t.toLowerCase(),
        }).expect(201),
      );
      const board = body<{ id: string; edit: number }>(
        await admin("post", "boards", owner, { code: "AR" + t, name: "Arch board " + t }).expect(
          201,
        ),
      );
      const archived = body<{ isActive: boolean; edit: number }>(
        await admin("post", `boards/${board.id}/archive`, owner, {
          expectedEdit: board.edit,
        }).expect(200),
      );
      expect(archived.isActive).toBe(false);
      const refused = await admin("post", "programmes", owner, {
        categoryId: category.id,
        boardId: board.id,
      }).expect(409);
      expect(refused.body).toMatchObject({ code: "archived_reference" });
      await admin("post", `boards/${board.id}/restore`, owner, {
        expectedEdit: archived.edit,
      }).expect(200);

      await admin("post", "programmes", owner, {
        categoryId: category.id,
        boardId: board.id,
      }).expect(201);
      const inUse = await admin("post", `categories/${category.id}/archive`, owner, {
        expectedEdit: category.edit,
      }).expect(409);
      expect(inUse.body).toMatchObject({ code: "in_use" });
      // Archived lists are filtered by status.
      const listed = body<{ items: unknown[] }>(
        await admin(
          "get",
          `boards?status=archived&q=${encodeURIComponent("Arch board " + t)}`,
          owner,
        ).expect(200),
      );
      expect(listed.items).toHaveLength(0);
    });

    it("refuses activation without content, and cross-category clones", async () => {
      const h = await hierarchy();
      const t = tag();
      const programme = body<{ id: string }>(
        await admin("post", "programmes", owner, { categoryId: h.category.id }).expect(201),
      );
      const syllabus = body<{ id: string }>(
        await admin("post", "syllabi", owner, {
          programmeId: programme.id,
          academicYear: "2027",
          name: "Empty " + t,
        }).expect(201),
      );
      const empty = body<{ id: string }>(
        await admin("post", `syllabi/${syllabus.id}/versions`, owner, {}).expect(201),
      );
      const refused = await admin("post", `versions/${empty.id}/activate`, owner, {
        expectedEdit: 0,
      }).expect(409);
      expect(refused.body).toMatchObject({ code: "activation_requirements" });

      const other = await hierarchy();
      const versionsBefore = await db.syllabusVersion.count({
        where: { syllabusId: other.syllabus.id },
      });
      await admin("post", `versions/${other.version.id}/retire`, owner, { expectedEdit: 0 }).expect(
        200,
      );
      const cross = await admin("post", `syllabi/${other.syllabus.id}/versions`, owner, {
        cloneFromVersionId: h.version.id,
      }).expect(400);
      expect(cross.body).toMatchObject({ code: "cross_category" });
      // The refused clone rolled back entirely: no new draft, no audit.
      expect(await db.syllabusVersion.count({ where: { syllabusId: other.syllabus.id } })).toBe(
        versionsBefore,
      );
    });

    it("rolls back a failed clone that already wrote its draft row", async () => {
      const h = await hierarchy();
      const subject = await db.subject.findUniqueOrThrow({ where: { id: h.subject.id } });
      // The subject is used only by this draft; retire it, then archive the subject.
      await admin("post", `versions/${h.version.id}/retire`, owner, { expectedEdit: 0 }).expect(
        200,
      );
      await admin("post", `subjects/${h.subject.id}/archive`, owner, {
        expectedEdit: subject.edit,
      }).expect(200);
      const before = await db.auditLog.count();
      const refused = await admin("post", `syllabi/${h.syllabus.id}/versions`, owner, {
        cloneFromVersionId: h.version.id,
      }).expect(409);
      expect(refused.body).toMatchObject({ code: "archived_reference" });
      expect(await db.syllabusVersion.count({ where: { syllabusId: h.syllabus.id } })).toBe(1);
      expect(await db.auditLog.count()).toBe(before);
    });

    it("pages lists with limit, offset and total", async () => {
      const t = tag();
      for (const n of [1, 2, 3])
        await admin("post", "boards", owner, { code: `P${n}${t}`, name: `Paged ${t} ${n}` }).expect(
          201,
        );
      const page = body<{
        items: { name: string }[];
        total: number;
        limit: number;
        offset: number;
      }>(
        await admin(
          "get",
          `boards?q=${encodeURIComponent("Paged " + t)}&limit=2&offset=1`,
          owner,
        ).expect(200),
      );
      expect(page).toMatchObject({ total: 3, limit: 2, offset: 1 });
      expect(page.items.map((b) => b.name)).toEqual([`Paged ${t} 2`, `Paged ${t} 3`]);
    });
  });

  describe("request limits", () => {
    it("allows the many small changes of editing a syllabus (above the default 10 per action)", async () => {
      const t = tag();
      for (let n = 0; n < 12; n += 1)
        await admin("post", "boards", owner, {
          code: `RL${n}${t}`,
          name: `Limit ${t} ${n}`,
        }).expect(201);
    });

    it("answers 429 after 300 changes to one action in a session, without touching other actions or default limits", async () => {
      const proof = await token(ownerId);
      const cookie = "studyverse_session=" + proof;
      const settings = app.get(Sessions).settings;
      // 299 board creations already counted in this session's bucket for the action.
      await db.$executeRaw`
        INSERT INTO auth_rate_buckets (key, hits, expires_at)
        VALUES (${keyed(settings, "rate", "editing:TaxonomyController.createBoard:session:" + proof)},
                299, now() + interval '15 minutes')`;
      const t = tag();
      await admin("post", "boards", cookie, { code: "Q" + t, name: "Quota " + t }).expect(201);
      const limited = await admin("post", "boards", cookie, {
        code: "Q2" + t,
        name: "Over quota " + t,
      }).expect(429);
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
      expect(await db.board.count({ where: { code: "Q2" + t } })).toBe(0);
      // Per action: another taxonomy action in the same session is unaffected.
      await admin("post", "levels", cookie, { code: "Q" + t, name: "Quota level " + t }).expect(
        201,
      );
      // Another session has its own bucket for the same action.
      await admin("post", "boards", owner, { code: "Q3" + t, name: "Other session " + t }).expect(
        201,
      );
      // Default-tier routes keep 10 changes per action and session. The Staff routes need
      // a recent Owner sign-in, so these are refused, but each still counts.
      const target = randomUUID();
      for (let n = 0; n < 10; n += 1) {
        const status = (await api("post", `admin/staff/${target}/suspend`, cookie, {})).status;
        expect(status).not.toBe(429);
      }
      await api("post", `admin/staff/${target}/suspend`, cookie, {}).expect(429);
    });
  });

  describe("shared catalogue (exam categories and subjects)", () => {
    it("refuses every shared-catalogue change to Staff holding taxonomy.manage, so courses, tests and products keep their visibility", async () => {
      const { t, category, subject } = await shared();
      const used = await crossModule(category.id, subject.id);
      const snapshot = () =>
        Promise.all([
          db.examCategory.findUniqueOrThrow({ where: { id: category.id } }),
          db.subject.findUniqueOrThrow({ where: { id: subject.id } }),
          db.course.findUniqueOrThrow({
            where: { id: used.course.id },
            include: { examCategories: true, subjects: true },
          }),
          db.test.findUniqueOrThrow({
            where: { id: used.test.id },
            include: { examCategories: true, subjects: true },
          }),
          db.product.findUniqueOrThrow({ where: { id: used.product.id } }),
        ]);
      const before = await snapshot();
      const auditsBefore = await db.auditLog.count({
        where: { targetId: { in: [category.id, subject.id] } },
      });

      const member = await user("STAFF");
      await override(member, "taxonomy.manage", "ALLOW");
      const staff = await session(member);
      const edit = { expectedEdit: 0 };
      const acknowledged = { expectedEdit: 0, acknowledgeImpact: true };
      for (const [method, path, payload] of [
        ["post", `categories/${category.id}/archive`, acknowledged],
        ["post", `categories/${category.id}/restore`, acknowledged],
        ["patch", `categories/${category.id}`, { ...edit, name: "Renamed by Staff" }],
        [
          "post",
          "categories",
          { name: "Staff category " + t, slug: "staff-cat-" + t.toLowerCase() },
        ],
        ["post", `subjects/${subject.id}/archive`, acknowledged],
        ["post", `subjects/${subject.id}/restore`, acknowledged],
        ["patch", `subjects/${subject.id}`, { ...edit, name: "Renamed by Staff" }],
        ["post", "subjects", { name: "Staff subject " + t, slug: "staff-sub-" + t.toLowerCase() }],
      ] as const)
        await admin(method, path, staff, payload).expect(403);
      await admin("get", `categories/${category.id}/impact`, staff).expect(403);
      await admin("get", `subjects/${subject.id}/impact`, staff).expect(403);

      // Nothing changed anywhere, and nothing was audited.
      expect(await snapshot()).toEqual(before);
      expect(
        await db.auditLog.count({ where: { targetId: { in: [category.id, subject.id] } } }),
      ).toBe(auditsBefore);
      expect(await db.examCategory.count({ where: { slug: "staff-cat-" + t.toLowerCase() } })).toBe(
        0,
      );
      // Taxonomy-owned changes and reading the shared lists still work for them.
      await admin("get", `categories?q=${encodeURIComponent("Shared " + t)}`, staff).expect(200);
      await admin("get", "subjects", staff).expect(200);
      await admin("post", "programmes", staff, { categoryId: category.id }).expect(201);
    });

    it("makes the Owner acknowledge the cross-module impact of archiving or restoring, and audits it", async () => {
      const { category, subject } = await shared();
      await crossModule(category.id, subject.id);
      const impact = body(
        await admin("get", `categories/${category.id}/impact`, owner).expect(200),
      );
      expect(impact).toEqual({
        courses: 1,
        tests: 1,
        products: 1,
        programmes: 0,
        syllabusEditions: 0,
      });

      const unconfirmed = await admin("post", `categories/${category.id}/archive`, owner, {
        expectedEdit: category.edit,
      }).expect(409);
      expect(unconfirmed.body).toMatchObject({ code: "cross_module_impact" });
      expect(body<{ detail: string }>(unconfirmed).detail).toContain(
        "1 course, 1 test, 1 bookstore product",
      );
      expect(
        (await db.examCategory.findUniqueOrThrow({ where: { id: category.id } })).isActive,
      ).toBe(true);

      const archived = body<{ isActive: boolean; edit: number }>(
        await admin("post", `categories/${category.id}/archive`, owner, {
          expectedEdit: category.edit,
          acknowledgeImpact: true,
        }).expect(200),
      );
      expect(archived.isActive).toBe(false);
      const entry = await db.auditLog.findFirstOrThrow({
        where: { targetId: category.id, action: "taxonomy.category.archive" },
      });
      expect(entry.metadata).toMatchObject({ impact: { courses: 1, tests: 1, products: 1 } });

      // Restoring shows it again in the same places: the same acknowledgement applies.
      await admin("post", `categories/${category.id}/restore`, owner, {
        expectedEdit: archived.edit,
      }).expect(409);
      await admin("post", `categories/${category.id}/restore`, owner, {
        expectedEdit: archived.edit,
        acknowledgeImpact: true,
      }).expect(200);

      // A subject used by an active edition stays in use whatever is acknowledged.
      const h = await hierarchy();
      const inUse = await admin("post", `subjects/${h.subject.id}/archive`, owner, {
        expectedEdit: h.subject.edit,
        acknowledgeImpact: true,
      }).expect(409);
      expect(inUse.body).toMatchObject({ code: "in_use" });
      // An entry no other module uses needs no acknowledgement.
      const { subject: unused } = await shared();
      await admin("post", `subjects/${unused.id}/archive`, owner, {
        expectedEdit: unused.edit,
      }).expect(200);
    });
  });

  describe("cloning and placements", () => {
    it("clones only published editions of a syllabus for the same programme", async () => {
      const h = await hierarchy();
      await admin("post", `versions/${h.version.id}/activate`, owner, { expectedEdit: 0 }).expect(
        200,
      );
      const syllabus = (programmeId: string, academicYear: string) =>
        admin("post", "syllabi", owner, {
          programmeId,
          academicYear,
          name: `Clone ${h.t} ${academicYear}`,
        })
          .expect(201)
          .then((response) => body<{ id: string }>(response).id);

      // Next year's syllabus for the same programme: allowed, content copied.
      const nextYear = await syllabus(h.programme.id, "2027-28");
      const cloned = body<{ id: string; state: string }>(
        await admin("post", `syllabi/${nextYear}/versions`, owner, {
          cloneFromVersionId: h.version.id,
        }).expect(201),
      );
      expect(cloned.state).toBe("DRAFT");
      expect(await db.topic.count({ where: { syllabusVersionId: cloned.id } })).toBe(1);

      // Same category, different programme (no board, no level): refused.
      const other = body<{ id: string }>(
        await admin("post", "programmes", owner, { categoryId: h.category.id }).expect(201),
      );
      const elsewhere = await syllabus(other.id, "2027-28");
      const refused = await admin("post", `syllabi/${elsewhere}/versions`, owner, {
        cloneFromVersionId: h.version.id,
      }).expect(400);
      expect(refused.body).toMatchObject({ code: "incompatible_source" });
      expect(await db.syllabusVersion.count({ where: { syllabusId: elsewhere } })).toBe(0);

      // A draft of another syllabus for the same programme: refused.
      const third = await syllabus(h.programme.id, "2028-29");
      const draft = await admin("post", `syllabi/${third}/versions`, owner, {
        cloneFromVersionId: cloned.id,
      }).expect(400);
      expect(draft.body).toMatchObject({ code: "incompatible_source" });
    });

    it("accepts new placements only in an active edition, while retired content stays readable", async () => {
      const selectors = app.get(TaxonomySelectors);
      const h = await hierarchy();
      const place = (placement: Parameters<TaxonomySelectors["assertPlaceable"]>[1]) =>
        db.$transaction((tx) => selectors.assertPlaceable(tx, placement));
      const full = {
        categoryId: h.category.id,
        versionId: h.version.id,
        offeringId: h.offering.id,
        chapterId: h.chapter.id,
        topicId: h.topic.id,
      };
      await expect(place(full)).rejects.toMatchObject({ response: { code: "not_placeable" } });
      await admin("post", `versions/${h.version.id}/activate`, owner, { expectedEdit: 0 }).expect(
        200,
      );
      await expect(place(full)).resolves.toBeUndefined();
      // Levels must belong together, in the one edition and category.
      const other = await hierarchy();
      await expect(place({ ...full, topicId: other.topic.id })).rejects.toMatchObject({
        status: 404,
      });
      await expect(place({ ...full, categoryId: other.category.id })).rejects.toMatchObject({
        response: { code: "cross_category" },
      });

      await admin("post", `versions/${h.version.id}/retire`, owner, { expectedEdit: 1 }).expect(
        200,
      );
      await expect(place(full)).rejects.toMatchObject({ response: { code: "not_placeable" } });
      // History: the retired edition's content is still served by the selectors.
      const member = await user("STAFF");
      await override(member, "question.read", "ALLOW");
      const reader = await session(member);
      const topics = body<{ id: string }[]>(
        await api("get", `taxonomy/chapters/${h.chapter.id}/topics`, reader).expect(200),
      );
      expect(topics.map((topic) => topic.id)).toEqual([h.topic.id]);
    });

    it("finds categories and paths beyond one page by server-side search", async () => {
      const h = await hierarchy();
      await admin("post", `versions/${h.version.id}/activate`, owner, { expectedEdit: 0 }).expect(
        200,
      );
      const categories = body<{ items: { id: string }[]; total: number }>(
        await api("get", `taxonomy/categories?q=${encodeURIComponent(h.t)}&limit=5`, owner).expect(
          200,
        ),
      );
      expect(categories.items.map((c) => c.id)).toEqual([h.category.id]);
      const paths = body<{ items: { versionId: string }[] }>(
        await api(
          "get",
          `taxonomy/paths?categoryId=${h.category.id}&q=${encodeURIComponent("Syllabus " + h.t)}`,
          owner,
        ).expect(200),
      );
      expect(paths.items.map((p) => p.versionId)).toEqual([h.version.id]);
      const programmes = body<{ items: { id: string }[] }>(
        await admin("get", `programmes?q=${encodeURIComponent("Board " + h.t)}`, owner).expect(200),
      );
      expect(programmes.items.map((p) => p.id)).toEqual([h.programme.id]);
    });
  });

  describe("concurrency", () => {
    it("lets exactly one of two concurrent activations succeed", async () => {
      const h = await hierarchy();
      const results = await Promise.all([
        admin("post", `versions/${h.version.id}/activate`, owner, { expectedEdit: 0 }),
        admin("post", `versions/${h.version.id}/activate`, owner, { expectedEdit: 0 }),
      ]);
      expect(results.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([200, 409]);
      expect(
        await db.auditLog.count({
          where: { targetId: h.version.id, action: "taxonomy.version.activate" },
        }),
      ).toBe(1);
    });

    it("creates one of two concurrent identical boards", async () => {
      const t = tag();
      const results = await Promise.all([
        admin("post", "boards", owner, { code: "C" + t, name: "Concurrent " + t }),
        admin("post", "boards", owner, { code: "C" + t, name: "Concurrent " + t }),
      ]);
      expect(results.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([201, 409]);
      expect(await db.board.count({ where: { code: "C" + t } })).toBe(1);
    });
  });
});
