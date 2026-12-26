// Institution branding over HTTP, PostgreSQL and real files: logos, who may change and
// read them, what finalized papers keep, and what happens when branding changes at the
// same moment as a paper is finalized.
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaService } from "../src/database/prisma.service.js";
import { LOGOS_PER_DAY } from "../src/institutions/institution-logos.service.js";
import { readDraft, snapshotOf } from "../src/papers/paper-snapshot.js";
import { canonicalJson, sha256 } from "../src/questions/question-content.js";
import { connectAsApp, connectAsMigrator, expectRefused, waitUntilBlocked } from "./support/db.js";
import { body, examFixture, many, tag, type Json } from "./support/exam.js";

type Logo = { id: string; width: number; height: number } | null;
type Branding = { name: string; logo: Logo; edit: number };
type Paper = {
  id: string;
  edit: number;
  status: string;
  digest: string;
  institutionName: string;
  logo: Logo;
  footer: string | null;
  sets: { label: string }[];
};

const media = mkdtempSync(join(tmpdir(), "sv-logos-"));
/** A logo of its own colour, so that no two are the same version. */
let shade = 0;
const picture = async (width = 120, height = 60) => {
  shade++;
  const background = { r: shade % 256, g: shade >> 8, b: 90, alpha: 0.5 };
  return (
    await sharp({ create: { width, height, channels: 4, background } })
      .png()
      .toBuffer()
  ).toString("base64");
};
const fileHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const code = (response: { body: unknown }) => body<{ code: string }>(response).code;

describe("Institution branding", () => {
  let db: PrismaService;
  let owner: string;
  let ownerId: string;
  const { current, api, institution, staff, cancel, place, questions, shared } = examFixture({
    MEDIA_STORAGE_DIR: media,
  });
  beforeAll(() => {
    ({ db, owner, ownerId } = current());
  });
  afterAll(() => {
    rmSync(media, { recursive: true, force: true });
  });

  const OWN = "institution/branding";
  const admin = (id: string) => `admin/institutions/${id}`;
  const branding = async (cookie: string) =>
    body<Branding>(await api("get", OWN, cookie).expect(200));
  const send = (cookie: string, path: string, edit: number, data: string, more: Json = {}) =>
    api("post", path + "/logo", cookie, {
      mimeType: "image/png",
      data,
      expectedEdit: edit,
      ...more,
    });
  /** Gives the institution a new logo with its own account. */
  const upload = async (cookie: string, data?: string) =>
    body<Branding>(
      await send(cookie, OWN, (await branding(cookie)).edit, data ?? (await picture())).expect(200),
    );
  const rename = async (id: string, name: string) => {
    const { edit } = body<Branding>(await api("get", admin(id), owner).expect(200));
    await api("put", admin(id) + "/name", owner, { name, expectedEdit: edit }).expect(200);
  };
  const file = async (logoId: string) => {
    const row = await db.institutionLogo.findUniqueOrThrow({ where: { id: logoId } });
    return { row, path: join(media, row.storageKey) };
  };
  const bytes = (cookie: string, logoId: string) =>
    api("get", `${OWN}/logos/${logoId}`, cookie).buffer(true);
  const suspend = async (id: string) => {
    await api("post", admin(id) + "/suspend", owner, { reason: "Fixture" }).expect(200);
  };

  const papers = "institution/papers";
  const read = async (cookie: string, id: string) =>
    body<Paper & Record<string, unknown>>(await api("get", `${papers}/${id}`, cookie).expect(200));
  const confirm = (cookie: string, p: Pick<Paper, "id" | "edit" | "digest">) =>
    api("post", `${papers}/${p.id}/finalize`, cookie, { expectedEdit: p.edit, digest: p.digest });
  const finalize = async (cookie: string, id: string) => {
    await confirm(cookie, await read(cookie, id)).expect(200);
    return read(cookie, id);
  };
  /** An institution that can make papers, and one draft of five questions. */
  async function school(more: Json = {}) {
    const at = await place();
    const a = await institution([at.categoryId]);
    const list = [...(await questions(at, many(3))), ...(await shared(at, many(2)))];
    const create = async (extra: Json = {}) =>
      body<{ id: string }>(
        await api("post", papers, a.cookie, {
          categoryId: at.categoryId,
          versionId: at.versionId,
          title: "Unit test " + tag(),
          subtitle: "",
          subjects: [],
          examDate: null,
          minutes: 45,
          instructions: "",
          expectedEdit: 0,
          sections: [
            {
              title: "Part A",
              instructions: "",
              marks: 400,
              negative: 0,
              questions: list.map(({ revisionId }) => ({ revisionId })),
            },
          ],
          ...more,
          ...extra,
        }).expect(201),
      ).id;
    return { ...a, at, list, create, paper: await create() };
  }

  describe("Logos", () => {
    it("uploads, replaces and removes a logo, and keeps every version", async () => {
      const a = await institution([]);
      expect(await branding(a.cookie)).toMatchObject({ logo: null, edit: 0 });
      const first = await upload(a.cookie);
      expect(first).toMatchObject({ logo: { width: 120, height: 60 }, edit: 1 });
      const second = await upload(a.cookie, await picture(2000, 500));
      expect(second).toMatchObject({ logo: { width: 1000, height: 250 }, edit: 2 });
      expect(second.logo!.id).not.toBe(first.logo!.id);
      const removed = body<Branding>(
        await api("post", OWN + "/logo/remove", a.cookie, { expectedEdit: 2 }).expect(200),
      );
      expect(removed).toMatchObject({ logo: null, edit: 3 });
      // Removing nothing changes nothing.
      await api("post", OWN + "/logo/remove", a.cookie, { expectedEdit: 3 }).expect(200);
      expect((await branding(a.cookie)).edit).toBe(3);

      for (const { logo } of [first, second]) {
        const { row, path } = await file(logo!.id);
        expect(row).toMatchObject({ institutionId: a.id, uploadedById: a.userId });
        expect(row.storageKey).toBe(`logos/${a.id}/${logo!.id}.png`);
        expect(fileHash(readFileSync(path))).toBe(row.sha256);
      }
      const events = await db.auditLog.findMany({
        where: { targetId: a.id, action: { startsWith: "institution.logo" } },
        orderBy: { createdAt: "asc" },
      });
      expect(events.map((e) => [e.action, e.actorUserId, e.metadata])).toEqual([
        ["institution.logo.replace", a.userId, { before: null, after: first.logo!.id }],
        ["institution.logo.replace", a.userId, { before: first.logo!.id, after: second.logo!.id }],
        ["institution.logo.remove", a.userId, { before: second.logo!.id, after: null }],
      ]);
    });

    it("accepts JPEG and WebP, and serves every logo as a private PNG", async () => {
      const a = await institution([]);
      for (const [i, type] of (["jpeg", "webp"] as const).entries()) {
        const data = await sharp(Buffer.from(await picture(), "base64"))
          .flatten()
          .toFormat(type)
          .toBuffer();
        const { logo } = body<Branding>(
          await send(a.cookie, OWN, i, data.toString("base64"), {
            mimeType: "image/" + type,
          }).expect(200),
        );
        const response = await bytes(a.cookie, logo!.id).expect(200);
        expect(response.headers).toMatchObject({
          "content-type": "image/png",
          "cache-control": "private, no-store",
          "content-security-policy": "default-src 'none'; sandbox",
          "x-content-type-options": "nosniff",
        });
        expect(fileHash(body<Buffer>(response))).toBe((await file(logo!.id)).row.sha256);
      }
    });

    it("lets the Owner do the same, and rename the institution", async () => {
      const a = await institution([]);
      const set = body<Branding>(await send(owner, admin(a.id), 0, await picture()).expect(200));
      expect(set).toMatchObject({ id: a.id, logo: { width: 120, height: 60 }, edit: 1 });
      expect((await branding(a.cookie)).logo).toEqual(set.logo);
      await api("get", `${admin(a.id)}/logos/${set.logo!.id}`, owner).expect(200);
      const named = await api("put", admin(a.id) + "/name", owner, {
        name: "  Example Academy  ",
        expectedEdit: 1,
      }).expect(200);
      expect(named.body).toMatchObject({ name: "Example Academy", edit: 2 });
      expect(await branding(a.cookie)).toMatchObject({ name: "Example Academy" });
      const audited = await db.auditLog.findFirstOrThrow({
        where: { targetId: a.id, action: "institution.rename" },
      });
      expect(audited).toMatchObject({
        actorUserId: ownerId,
        metadata: { after: "Example Academy" },
      });
      await api("put", admin(a.id) + "/name", owner, { name: " ", expectedEdit: 2 }).expect(400);
      const late = { name: "From an old page", expectedEdit: 1 };
      expect(code(await api("put", admin(a.id) + "/name", owner, late).expect(409))).toBe(
        "edit_conflict",
      );
      expect((await branding(a.cookie)).name).toBe("Example Academy");
      const cleared = await api("post", admin(a.id) + "/logo/remove", owner, {
        expectedEdit: 2,
      }).expect(200);
      expect(cleared.body).toMatchObject({ logo: null, edit: 3 });
    });

    it("refuses invalid, disguised, damaged and oversized files, and stores nothing", async () => {
      const a = await institution([]);
      const png = Buffer.from(await picture(), "base64");
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
      const cases: [Buffer, string, number][] = [
        [svg, "image/png", 400],
        [svg, "image/svg+xml", 400],
        [png, "image/jpeg", 400],
        [png, "image/gif", 400],
        [Buffer.from("MZ not an image"), "image/png", 400],
        [png.subarray(0, 60), "image/png", 400],
        [Buffer.alloc(2 * 1024 * 1024 + 1), "image/png", 400],
        [Buffer.alloc(5 * 1024 * 1024), "image/png", 413],
      ];
      for (const [data, mimeType, status] of cases)
        await send(a.cookie, OWN, 0, data.toString("base64"), { mimeType }).expect(status);
      await send(a.cookie, OWN, 0, "%%%").expect(400);
      expect(await branding(a.cookie)).toMatchObject({ logo: null, edit: 0 });
      expect(await db.institutionLogo.count({ where: { institutionId: a.id } })).toBe(0);
      expect(readdirSync(media, { recursive: true }).join()).not.toContain(a.id);
    });

    it("keeps one version of the same image, and repairs its file when it was lost", async () => {
      const a = await institution([]);
      const data = await picture();
      const { logo } = await upload(a.cookie, data);
      const again = await upload(a.cookie, data);
      expect(again).toMatchObject({ logo, edit: 1 });
      const { path } = await file(logo!.id);
      rmSync(path);
      await upload(a.cookie);
      expect((await upload(a.cookie, data)).logo).toEqual(logo);
      expect(readFileSync(path).length).toBeGreaterThan(0);
      expect(await db.institutionLogo.count({ where: { institutionId: a.id } })).toBe(2);
    });

    it.each(["the Owner", "the institution"])(
      "lets a change by %s wait for one that is being saved, then refuses it",
      async (who) => {
        const a = await institution([]);
        const { edit } = await upload(a.cookie);
        const data = await picture();
        const other = await connectAsMigrator();
        try {
          await other.query("BEGIN");
          await other.query("UPDATE institutions SET edit = edit + 1 WHERE id = $1", [a.id]);
          let answered = false;
          const pending = (
            who === "the Owner"
              ? send(owner, admin(a.id), edit, data)
              : send(a.cookie, OWN, edit, data)
          ).then((r) => {
            answered = true;
            return r;
          });
          await new Promise((resolve) => setTimeout(resolve, 400));
          expect(answered).toBe(false);
          await other.query("COMMIT");
          expect(code(await pending)).toBe("edit_conflict");
          expect(await branding(a.cookie)).toMatchObject({ edit: edit + 1 });
          expect(readdirSync(join(media, "logos", a.id))).toHaveLength(1);
        } finally {
          await other.end();
        }
      },
    );

    it("stops an institution from storing versions without end", async () => {
      const a = await institution([]);
      await db.institutionLogo.createMany({
        data: Array.from({ length: LOGOS_PER_DAY }, (_, i) => ({
          institutionId: a.id,
          sha256: String(i).padStart(64, "0"),
          mimeType: "image/png",
          byteSize: 1,
          width: 1,
          height: 1,
          storageKey: `logos/${a.id}/${i}.png`,
          uploadedById: a.userId,
        })),
      });
      const refused = await send(a.cookie, OWN, 0, await picture()).expect(409);
      expect(code(refused)).toBe("logo_limit");
      expect((await branding(a.cookie)).logo).toBeNull();
    });

    it("leaves no file behind when the change is refused, and no record when storage fails", async () => {
      const a = await institution([]);
      const stale = await send(a.cookie, OWN, 5, await picture()).expect(409);
      expect(code(stale)).toBe("edit_conflict");
      expect(await db.institutionLogo.count({ where: { institutionId: a.id } })).toBe(0);
      expect(readdirSync(join(media, "logos", a.id))).toEqual([]);
      chmodSync(join(media, "logos", a.id), 0o500);
      try {
        await send(a.cookie, OWN, 0, await picture()).expect(500);
      } finally {
        chmodSync(join(media, "logos", a.id), 0o700);
      }
      expect(await db.institutionLogo.count({ where: { institutionId: a.id } })).toBe(0);
      expect((await branding(a.cookie)).logo).toBeNull();
    });
  });

  describe("Access", () => {
    it("keeps institutions apart", async () => {
      const [a, b] = [await institution([]), await institution([])];
      const { logo } = await upload(a.cookie);
      await bytes(b.cookie, logo!.id).expect(404);
      await bytes(a.cookie, randomUUID()).expect(404);
      await api("get", `${admin(b.id)}/logos/${logo!.id}`, owner).expect(404);
      // An institution cannot name another one, or use the Owner's routes.
      await send(b.cookie, admin(a.id), 1, await picture()).expect(403);
      await api("put", admin(b.id) + "/name", b.cookie, { name: "Mine", expectedEdit: 0 }).expect(
        403,
      );
      expect((await branding(b.cookie)).logo).toBeNull();
      // Nor does the database let one refer to the other's logo.
      const app = await connectAsApp();
      try {
        await app.query("BEGIN");
        const use = "UPDATE institutions SET logo_id = $1 WHERE id = $2";
        await expectRefused(app, use, /institutions_logo_id_id_fkey/, [logo!.id, b.id]);
        for (const change of [
          "UPDATE institution_logos SET width = 1",
          "DELETE FROM institution_logos",
        ])
          await expectRefused(app, change, /permission denied/);
      } finally {
        await app.query("ROLLBACK");
        await app.end();
      }
    });

    it("stops with the subscription and with a suspension", async () => {
      const a = await institution([]);
      const { logo } = await upload(a.cookie);
      const attempts = [
        () => api("get", OWN, a.cookie),
        () => bytes(a.cookie, logo!.id),
        async () => send(a.cookie, OWN, 1, await picture()),
        () => api("post", OWN + "/logo/remove", a.cookie, { expectedEdit: 1 }),
      ];
      await cancel(a.id);
      for (const attempt of attempts) {
        const response = await attempt();
        expect([response.status, code(response)]).toEqual([403, "subscription_inactive"]);
      }
      await suspend(a.id);
      for (const attempt of attempts) expect((await attempt()).status).toBe(401);
      // The Owner still manages it, and nothing was lost.
      const detail = await api("get", admin(a.id), owner).expect(200);
      expect(detail.body).toMatchObject({ logo, status: "SUSPENDED" });
      await api("get", `${admin(a.id)}/logos/${logo!.id}`, owner).expect(200);
    });

    it("is closed to visitors and to Staff with every permission", async () => {
      const a = await institution([]);
      const { logo } = await upload(a.cookie);
      const keys = await db.permission.findMany({ select: { key: true } });
      const s = await staff(keys.map((k) => k.key));
      const data = await picture();
      for (const [cookie, own] of [
        [s.cookie, 403],
        ["", 401],
      ] as const) {
        const outcomes = [
          await api("get", OWN, cookie),
          await bytes(cookie, logo!.id),
          await send(cookie, OWN, 1, data),
          await api("post", OWN + "/logo/remove", cookie, { expectedEdit: 1 }),
          await api("get", `${admin(a.id)}/logos/${logo!.id}`, cookie),
          await send(cookie, admin(a.id), 1, data),
          await api("post", admin(a.id) + "/logo/remove", cookie, { expectedEdit: 1 }),
          await api("put", admin(a.id) + "/name", cookie, { name: "Other", expectedEdit: 1 }),
        ];
        expect(outcomes.map((r) => r.status)).toEqual(outcomes.map(() => own));
      }
      expect(await branding(a.cookie)).toMatchObject({ logo, edit: 1 });
    });
  });

  describe("Papers", () => {
    it("prints the current branding on a draft, without a platform footer", async () => {
      const a = await school();
      expect(await read(a.cookie, a.paper)).toMatchObject({ logo: null, footer: null });
      const { logo, name } = await upload(a.cookie);
      expect(await read(a.cookie, a.paper)).toMatchObject({
        logo,
        footer: null,
        institutionName: name,
      });
    });

    it("keeps the name and logo of a finalized paper, in every set, whatever changes later", async () => {
      const a = await school({ setCount: 4 });
      const { logo, name } = await upload(a.cookie);
      const final = await finalize(a.cookie, a.paper);
      expect(final).toMatchObject({ status: "FINAL", logo, institutionName: name, footer: null });
      // One name, logo and footer for the paper; the sets hold nothing but their order.
      expect(final.sets).toHaveLength(4);
      for (const set of final.sets) expect(Object.keys(set).toSorted()).toEqual(["label", "order"]);
      const { content, digest, logoId } = await db.paperSnapshot.findUniqueOrThrow({
        where: { paperId: a.paper },
      });
      const { row } = await file(logo!.id);
      expect(logoId).toBe(logo!.id);
      expect(content).toMatchObject({
        v: 3,
        institutionName: name,
        footer: null,
        logo: { ...logo, sha256: row.sha256, mimeType: "image/png" },
      });
      expect(sha256(canonicalJson(content))).toBe(digest);
      const printed = body<Buffer>(await bytes(a.cookie, logo!.id).expect(200));

      const next = await upload(a.cookie);
      await rename(a.id, "Renamed " + tag());
      expect(await read(a.cookie, a.paper)).toEqual(final);
      await api("post", OWN + "/logo/remove", a.cookie, {
        expectedEdit: (await branding(a.cookie)).edit,
      }).expect(200);
      await api("post", `${papers}/${a.paper}/archive`, a.cookie).expect(200);
      const archived = await read(a.cookie, a.paper);
      expect(archived).toMatchObject({ status: "ARCHIVED", logo, institutionName: name, digest });
      expect(body<Buffer>(await bytes(a.cookie, logo!.id).expect(200))).toEqual(printed);
      expect(next.logo!.id).not.toBe(logo!.id);
    });

    it("leaves a paper finalized without a logo without one", async () => {
      const a = await school();
      const final = await finalize(a.cookie, a.paper);
      expect(final.logo).toBeNull();
      await upload(a.cookie);
      expect(await read(a.cookie, a.paper)).toEqual(final);
      expect(
        await db.paperSnapshot.findUniqueOrThrow({ where: { paperId: a.paper } }),
      ).toMatchObject({ logoId: null, content: { logo: null } });
    });

    it("shows a paper of Phase 6E with its footer and no logo, and copies it with the current branding", async () => {
      const a = await school();
      const { logo: _logo, ...content } = snapshotOf(
        (await db.$transaction((tx) => readDraft(tx, a.paper)))!,
        { name: "Name of that time", logo: null },
      );
      const old = { ...content, v: 2, footer: "Powered by Photon Educare" };
      const digest = sha256(canonicalJson(old));
      const when = new Date();
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE exam_papers SET status = 'FINAL', finalized_at = ${when}, finalized_by_id = ${a.userId}::uuid WHERE id = ${a.paper}::uuid`;
        await tx.paperSnapshot.create({ data: { paperId: a.paper, digest, content: old } });
        await tx.questionUsage.createMany({
          data: a.list.map((q) => ({ ...q, paperId: a.paper, institutionId: a.id, usedAt: when })),
        });
      });
      const { logo, name } = await upload(a.cookie);
      expect(await read(a.cookie, a.paper)).toMatchObject({
        status: "FINAL",
        digest,
        institutionName: "Name of that time",
        logo: null,
        footer: "Powered by Photon Educare",
      });
      const copy = body<{ id: string }>(
        await api("post", `${papers}/${a.paper}/duplicate`, a.cookie, {
          requestKey: randomUUID(),
        }).expect(201),
      );
      expect(await read(a.cookie, copy.id)).toMatchObject({
        status: "DRAFT",
        institutionName: name,
        logo,
        footer: null,
      });
      // Reading and copying it rewrote nothing.
      const kept = await db.paperSnapshot.findUniqueOrThrow({ where: { paperId: a.paper } });
      expect(kept).toMatchObject({ digest, content: old, logoId: null });
    });

    it("refuses to finalize a paper previewed with other branding", async () => {
      const a = await school();
      const change = {
        logo: () => upload(a.cookie),
        replacement: () => upload(a.cookie),
        removal: async () =>
          api("post", OWN + "/logo/remove", a.cookie, {
            expectedEdit: (await branding(a.cookie)).edit,
          }).expect(200),
        name: () => rename(a.id, "Renamed " + tag()),
      };
      for (const apply of Object.values(change)) {
        const preview = await read(a.cookie, a.paper);
        await apply();
        const refused = await confirm(a.cookie, preview).expect(409);
        expect(code(refused)).toBe("stale_preview");
        expect(await db.paperSnapshot.count({ where: { paperId: a.paper } })).toBe(0);
      }
      expect(await finalize(a.cookie, a.paper)).toMatchObject({ status: "FINAL", logo: null });
    });

    it.each(["name", "logo"])(
      "waits for a change of the %s that is being saved, then refuses the old preview",
      async (what) => {
        const a = await school();
        const { logo } = await upload(a.cookie);
        await upload(a.cookie);
        const preview = await read(a.cookie, a.paper);
        const [other, observer] = [await connectAsMigrator(), await connectAsApp()];
        try {
          await other.query("BEGIN");
          await other.query("SELECT id FROM institutions WHERE id = $1 FOR UPDATE", [a.id]);
          if (what === "name")
            await other.query("UPDATE institutions SET name = 'Just now' WHERE id = $1", [a.id]);
          else
            await other.query("UPDATE institutions SET logo_id = $2 WHERE id = $1", [
              a.id,
              logo!.id,
            ]);
          const pending = confirm(a.cookie, preview).then((r) => r);
          let pid: number | undefined;
          for (let i = 0; i < 200 && !pid; i++) {
            pid = (
              await observer.query<{ pid: number }>(
                `SELECT pid FROM pg_stat_activity
                  WHERE wait_event_type = 'Lock' AND query LIKE '%FROM institutions WHERE user_id%'`,
              )
            ).rows[0]?.pid;
            if (!pid) await new Promise((resolve) => setTimeout(resolve, 20));
          }
          await waitUntilBlocked(observer, pid ?? 0);
          await other.query("COMMIT");
          expect(code(await pending)).toBe("stale_preview");
          expect(await db.paperSnapshot.count({ where: { paperId: a.paper } })).toBe(0);
        } finally {
          await other.end();
          await observer.end();
        }
      },
    );

    it("gives simultaneous logo changes and finalizations one order", async () => {
      const a = await school();
      const start = await upload(a.cookie);
      const others = [await a.create(), await a.create()];
      const previews = await Promise.all([a.paper, ...others].map((id) => read(a.cookie, id)));
      const pictures = [await picture(), await picture(), await picture()];
      const [byOwner, byInstitution, third, ...done] = await Promise.all([
        send(owner, admin(a.id), start.edit, pictures[0]).then((r) => r),
        send(a.cookie, OWN, start.edit, pictures[1]).then((r) => r),
        send(owner, admin(a.id), start.edit, pictures[2]).then((r) => r),
        ...previews.map((p) => confirm(a.cookie, p).then((r) => r)),
      ]);
      // Exactly one of the changes won; the others were told that they saw older branding.
      const uploads = [byOwner, byInstitution, third];
      expect(uploads.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([200, 409, 409]);
      const now = await branding(a.cookie);
      expect(now.edit).toBe(start.edit + 1);
      expect(await db.institutionLogo.count({ where: { institutionId: a.id } })).toBe(2);
      expect(readdirSync(join(media, "logos", a.id))).toHaveLength(2);
      // Each paper was either finalized with the logo it was previewed with, or refused.
      for (const [i, response] of done.entries()) {
        const paper = await read(a.cookie, previews[i].id);
        if (response.status === 200)
          expect(paper).toMatchObject({ status: "FINAL", logo: start.logo });
        else {
          expect([response.status, code(response)]).toEqual([409, "stale_preview"]);
          expect(paper).toMatchObject({ status: "DRAFT", logo: now.logo });
        }
      }
    });

    it("reports a missing or damaged historical logo and never uses another one", async () => {
      const a = await school();
      const { logo } = await upload(a.cookie);
      const waiting = await a.create();
      const final = await finalize(a.cookie, a.paper);
      const { path } = await file(logo!.id);
      const original = readFileSync(path);
      const damage = [
        () => writeFileSync(path, Buffer.concat([original, Buffer.from("x")])),
        () => rmSync(path),
      ];
      for (const apply of damage) {
        apply();
        for (const response of [
          await api("get", `${OWN}/logos/${logo!.id}`, a.cookie),
          await api("get", `${admin(a.id)}/logos/${logo!.id}`, owner),
        ]) {
          expect(response.status).toBe(409);
          expect(response.body).toMatchObject({
            code: "logo_unavailable",
            detail: expect.stringContaining("Nothing was put in its place"),
          });
        }
        // The paper still names its own logo, and no new paper is frozen with a lost one.
        expect(await read(a.cookie, a.paper)).toEqual(final);
        const refused = await confirm(a.cookie, await read(a.cookie, waiting)).expect(409);
        expect(code(refused)).toBe("logo_unavailable");
        expect(await db.paperSnapshot.count({ where: { paperId: waiting } })).toBe(0);
      }
      // A new current logo does not stand in for it.
      const next = await upload(a.cookie);
      expect(await read(a.cookie, a.paper)).toMatchObject({ logo });
      await bytes(a.cookie, logo!.id).expect(409);
      expect(await finalize(a.cookie, waiting)).toMatchObject({ logo: next.logo });
      writeFileSync(path, original);
      expect(body<Buffer>(await bytes(a.cookie, logo!.id).expect(200))).toEqual(original);
    });
  });
});
