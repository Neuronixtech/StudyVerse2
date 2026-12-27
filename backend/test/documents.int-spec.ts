// PDF documents over HTTP, PostgreSQL and real files, with a stand-in for the renderer on a
// real socket: who may ask for and download them, that they are made once and exactly once,
// what happens when something fails, and that nothing but a finished file reveals answers.
import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { APP_CONFIG } from "../src/config/app-config.module.js";
import type { AppConfig } from "../src/config/app-config.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { DocumentWorker, MAX_ATTEMPTS } from "../src/documents/document-worker.js";
import { MAX_WAITING } from "../src/documents/document.service.js";
import { Renderer } from "../src/documents/renderer.js";
import { InstitutionAccess } from "../src/institutions/institution-access.service.js";
import { InstitutionLogos } from "../src/institutions/institution-logos.service.js";
import { digestOf, readDraft, snapshotOf } from "../src/papers/paper-snapshot.js";
import { FilesystemMediaStorage } from "../src/questions/question-media.js";
import { expectRefused, inRollback } from "./support/db.js";
import { body, examFixture, many, tag, type Json } from "./support/exam.js";

const folder = mkdtempSync(join(tmpdir(), "sv-docs-"));
const media = join(folder, "media");
const socket = join(folder, "print.sock");
type View = {
  kind: string;
  set: string;
  id: string | null;
  status: string;
  problem: string | null;
  pages: number | null;
  bytes: number | null;
};
const choice = (kind: string, set = "A") => ({ kind, set });
const all = ["PAPER", "SOLUTIONS", "KEY"].map((k) => choice(k));

describe("PDF documents", () => {
  let db: PrismaService;
  let owner: string;
  let worker: DocumentWorker;
  let server: Server;
  /** Every page the stand-in was asked to print, and what it does with the next ones. */
  let printed: string[] = [];
  let answer: (html: string) => Promise<number> | number = () => 200;
  const { current, api, institution, cancel, revoke, place, questions, shared, session, account } =
    examFixture({ MEDIA_STORAGE_DIR: media, DOCUMENT_RENDERER_SOCKET: socket });

  beforeAll(async () => {
    const { app } = current();
    ({ db, owner } = current());
    worker = app.get(DocumentWorker);
    server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (part: Buffer) => parts.push(part));
      req.on("end", () => {
        const html = Buffer.concat(parts).toString();
        printed.push(html);
        void (async () => {
          const status = await answer(html);
          if (status === 0) return res.destroy();
          res.writeHead(status, { "X-Pages": "3", "X-Renderer": "stand-in/1" });
          res.end(
            status === 200 ? "%PDF-" + createHash("sha256").update(html).digest("hex") : "{}",
          );
        })();
      });
    });
    await new Promise<void>((done) => server.listen(socket, done));
  });
  beforeEach(async () => {
    // Nothing of an earlier test is waiting, and the stand-in works.
    await db.paperDocument.updateMany({
      where: { status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "FAILED", problem: "failed", finishedAt: new Date() },
    });
    printed = [];
    answer = () => 200;
  });
  afterAll(() => {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });

  const base = (id: string) => `institution/papers/${id}`;
  const ask = (cookie: string, id: string, documents: Json[] = all) =>
    api("post", base(id) + "/documents", cookie, { documents });
  const list = async (cookie: string, id: string) =>
    body<{ available: boolean; items: View[] }>(
      await api("get", base(id) + "/documents", cookie).expect(200),
    ).items;
  const one = async (cookie: string, id: string, kind: string, set = "A") =>
    (await list(cookie, id)).find((d) => d.kind === kind && d.set === set)!;
  const download = (cookie: string, id: string, documentId: string) =>
    api("get", `${base(id)}/documents/${documentId}/file`, cookie).buffer(true);
  /** Everything waiting becomes due, as if its delay had passed. */
  const due = () =>
    db.paperDocument.updateMany({
      where: { status: { in: ["QUEUED", "RUNNING"] } },
      data: { availableAt: new Date(0) },
    });
  const code = (response: { body: unknown }) => body<{ code: string }>(response).code;

  /** An institution with a paper of five questions, finalized unless told otherwise. */
  async function school({ sets = 1, finalize = true, title = "Unit test " + tag() } = {}) {
    const at = await place();
    const a = await institution([at.categoryId]);
    const chosen = [...(await questions(at, many(3))), ...(await shared(at, many(2)))];
    const create = async () => {
      const { id } = body<{ id: string }>(
        await api("post", "institution/papers", a.cookie, {
          categoryId: at.categoryId,
          versionId: at.versionId,
          title,
          subtitle: "",
          subjects: [],
          examDate: null,
          minutes: 45,
          instructions: "",
          expectedEdit: 0,
          setCount: sets,
          sections: [
            {
              title: "Part A",
              instructions: "",
              marks: 400,
              negative: 0,
              questions: chosen.map(({ revisionId }) => ({ revisionId })),
            },
          ],
        }).expect(201),
      );
      if (finalize) {
        const p = body<{ edit: number; digest: string }>(
          await api("get", base(id), a.cookie).expect(200),
        );
        await api("post", base(id) + "/finalize", a.cookie, {
          expectedEdit: p.edit,
          digest: p.digest,
        }).expect(200);
      }
      return id;
    };
    return { ...a, at, chosen, create, paper: await create() };
  }

  it("makes the three documents, and serves each as a private download", async () => {
    const a = await school({ title: 'Test "1"/\u03b1' });
    expect((await list(a.cookie, a.paper)).map((d) => d.status)).toEqual(["NONE", "NONE", "NONE"]);
    const asked = await ask(a.cookie, a.paper).expect(202);
    expect(body<{ items: View[] }>(asked).items.map((d) => d.status)).toEqual(
      Array(3).fill("WAITING"),
    );
    await worker.drain();
    const items = await list(a.cookie, a.paper);
    for (const d of items) {
      expect(d).toMatchObject({ status: "READY", pages: 3, problem: null });
      const row = await db.paperDocument.findUniqueOrThrow({ where: { id: d.id! } });
      const response = await download(a.cookie, a.paper, d.id!).expect(200);
      const bytes = body<Buffer>(response);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(row.sha256);
      expect(bytes.length).toBe(d.bytes);
      expect(row).toMatchObject({ layout: 1, renderer: "stand-in/1", requestedById: a.userId });
      expect(response.headers).toMatchObject({
        "content-type": "application/pdf",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      });
      expect(response.headers["content-disposition"]).toMatch(
        /^attachment; filename="Test 1 - [\w ]+\.pdf"; filename\*=UTF-8''Test%201%20%CE%B1%20-%20[\w%]+\.pdf$/,
      );
    }
    // The question paper was printed from content without solutions; the key without questions.
    const [paper, solutions, key] = ["Question paper", "Solutions", "Answer key"].map((name) =>
      printed.find((h) => h.includes(`- ${name}</title>`))!,
    );
    expect(paper).toContain("Explain ");
    expect(paper).not.toContain("SECRET-SOLUTION");
    expect(solutions).toContain("SECRET-SOLUTION");
    expect(key).not.toMatch(/SECRET-SOLUTION|Explain /);
    expect(key).toContain("See solutions");
    // The API itself never carries an answer.
    expect(JSON.stringify([asked.body, items])).not.toContain("SECRET-SOLUTION");
    const events = await db.auditLog.findMany({
      where: { targetId: a.paper, action: { startsWith: "paper.documents" } },
      orderBy: { createdAt: "asc" },
    });
    expect(events.map((e) => e.action)).toEqual([
      "paper.documents.request",
      ...Array<string>(3).fill("paper.documents.download"),
    ]);
  });

  it("makes a document once, however often and however many at once ask for it", async () => {
    const a = await school();
    const answers = await Promise.all(Array.from({ length: 6 }, () => ask(a.cookie, a.paper)));
    expect(answers.map((r) => r.status)).toEqual(Array(6).fill(202));
    // Several workers share one queue.
    await Promise.all([worker.drain(), worker.drain(), worker.drain()]);
    expect(printed).toHaveLength(3);
    const before = await list(a.cookie, a.paper);
    await ask(a.cookie, a.paper).expect(202);
    await worker.drain();
    expect(printed).toHaveLength(3);
    expect(await list(a.cookie, a.paper)).toEqual(before);
  });

  describe("Several API instances", () => {
    /** The worker of another instance: its own connections, storage and renderer client. */
    const others: PrismaService[] = [];
    const instance = () => {
      const { app } = current();
      const config = app.get<AppConfig>(APP_CONFIG);
      const own = new PrismaService(config);
      others.push(own);
      return new DocumentWorker(
        own,
        config,
        app.get(InstitutionAccess),
        app.get(InstitutionLogos),
        new FilesystemMediaStorage(media),
        new Renderer(config),
      );
    };
    afterAll(() => Promise.all(others.map((o) => o.$disconnect())));

    it("never take the same job, however closely they race for it", async () => {
      const a = await school({ sets: 4 });
      const every = ["A", "B", "C", "D"].flatMap((s) =>
        ["PAPER", "SOLUTIONS", "KEY"].map((k) => choice(k, s)),
      );
      const workers = [worker, instance(), instance(), instance()];
      await ask(a.cookie, a.paper, every).expect(202);
      await Promise.all(workers.map((w) => w.drain()));
      expect(printed).toHaveLength(every.length);
      expect(new Set(printed).size).toBe(every.length);
      const rows = await db.paperDocument.findMany({ where: { paperId: a.paper } });
      expect(rows.map((r) => [r.status, r.attempts])).toEqual(every.map(() => ["READY", 1]));
      expect(readdirSync(join(media, "documents", a.id)).toSorted()).toEqual(
        rows.map((r) => `${r.id}-1.pdf`).toSorted(),
      );
    });

    it("share a renderer that prints one document at a time, and lose nothing by waiting", async () => {
      const a = await school();
      const b = await school();
      const workers = [worker, instance(), instance()];
      for (const s of [a, b]) await ask(s.cookie, s.paper).expect(202);
      const done: string[] = [];
      let printing = false;
      let refused = 0;
      // As the renderer itself does, which its own tests check.
      answer = async (html) => {
        if (printing) {
          refused++;
          return 503;
        }
        printing = true;
        await new Promise((r) => setTimeout(r, 30));
        printing = false;
        done.push(html);
        return 200;
      };
      const mine = { paperId: { in: [a.paper, b.paper] } };
      const waiting = () => db.paperDocument.count({ where: { ...mine, status: "QUEUED" } });
      for (let round = 0; round < 20 && (await waiting()); round++) {
        await due();
        await Promise.all(workers.map((w) => w.drain()));
      }
      expect(refused).toBeGreaterThan(0);
      expect(done).toHaveLength(6);
      expect(new Set(done).size).toBe(6);
      // Being told to wait costs no attempt.
      const rows = await db.paperDocument.findMany({ where: mine });
      expect(rows.map((r) => [r.status, r.attempts])).toEqual(rows.map(() => ["READY", 1]));
    });
  });

  it("prints every set with the order the paper was frozen with", async () => {
    const a = await school({ sets: 4 });
    const sets = ["A", "B", "C", "D"];
    await ask(
      a.cookie,
      a.paper,
      sets.flatMap((s) => ["PAPER", "SOLUTIONS"].map((k) => choice(k, s))),
    ).expect(202);
    await worker.drain();
    const { content } = await db.paperSnapshot.findUniqueOrThrow({ where: { paperId: a.paper } });
    const plan = (content as { sets: { label: string; order: number[] }[] }).sets;
    expect(plan.map((s) => s.label)).toEqual(sets);
    for (const { label, order } of plan)
      for (const name of ["Question paper", "Solutions"]) {
        const html = printed.find((h) => h.includes(`- Set ${label} - ${name}</title>`))!;
        const found = [...html.matchAll(/Explain ([0-9a-f-]{36})/g)].map((m) => m[1]);
        expect(found).toEqual(order.map((n) => a.chosen[n - 1].revisionId));
      }
  });

  it("refuses drafts, unknown sets, and requests that are not a list of documents", async () => {
    const draft = await school({ finalize: false });
    expect(code(await ask(draft.cookie, draft.paper).expect(409))).toBe("not_finalized");
    await api("get", base(draft.paper) + "/documents", draft.cookie).expect(409);
    const a = await school();
    expect(code(await ask(a.cookie, a.paper, [choice("PAPER", "B")]).expect(400))).toBe(
      "unknown_set",
    );
    for (const wrong of [
      [],
      [choice("OTHER")],
      [choice("PAPER", "Z")],
      [{ ...choice("KEY"), extra: 1 }],
      Array(13).fill(choice("KEY")),
    ])
      await ask(a.cookie, a.paper, wrong).expect(400);
    expect(await db.paperDocument.count({ where: { paperId: a.paper } })).toBe(0);
  });

  it("makes nothing of a paper finalized before its language was checked, and says why", async () => {
    const at = await place();
    const a = await institution([at.categoryId]);
    // Its questions are in English. Only a solution, which candidates never see, is not.
    const chosen = await questions(at, [{}, { solution: "SECRET संश्लेषण" }]);
    const { id } = body<{ id: string }>(
      await api("post", "institution/papers", a.cookie, {
        categoryId: at.categoryId,
        versionId: at.versionId,
        title: "An older paper",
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
            questions: chosen.map(({ revisionId }) => ({ revisionId })),
          },
        ],
      }).expect(201),
    );
    // As finalizing did it then.
    await db.$transaction(async (tx) => {
      const snapshot = snapshotOf((await readDraft(tx, id))!, { name: "School", logo: null });
      const now = new Date();
      await tx.examPaper.update({
        where: { id },
        data: { status: "FINAL", finalizedAt: now, finalizedById: a.userId },
      });
      await tx.paperSnapshot.create({
        data: { paperId: id, digest: digestOf(snapshot), content: snapshot },
      });
      await tx.questionUsage.createMany({
        data: chosen.map((q) => ({ ...q, paperId: id, institutionId: a.id, usedAt: now })),
      });
    });
    const state = body<{ problems: string[]; items: View[] }>(
      await api("get", base(id) + "/documents", a.cookie).expect(200),
    );
    expect(state.problems).toEqual([
      expect.stringContaining("in the answer or solution of question 2."),
    ]);
    expect(state.items.map((d) => d.status)).toEqual(["NONE", "NONE", "NONE"]);
    // Not even the question paper, whose own text could be printed.
    for (const documents of [all, [choice("PAPER")], [choice("KEY")]]) {
      const refused = await ask(a.cookie, id, documents).expect(409);
      expect(code(refused)).toBe("not_english");
      expect(JSON.stringify(refused.body)).not.toMatch(/SECRET|[\u0900-\u0dff]/);
    }
    await worker.drain();
    expect(printed).toEqual([]);
    expect(await db.paperDocument.count({ where: { paperId: id } })).toBe(0);
    expect(
      await db.auditLog.count({ where: { targetId: id, action: "paper.documents.request" } }),
    ).toBe(0);
    // It can still be read, and copied to be corrected.
    await api("get", base(id), a.cookie).expect(200);
    await api("post", base(id) + "/duplicate", a.cookie, { requestKey: randomUUID() }).expect(201);
  });

  describe("Access", () => {
    it("hides documents from other institutions, Staff, the Owner and visitors", async () => {
      const a = await school();
      const b = await school();
      // With a licence for the very category of the paper.
      const c = await institution([a.at.categoryId]);
      await ask(a.cookie, a.paper).expect(202);
      await worker.drain();
      const { id } = await one(a.cookie, a.paper, "KEY");
      for (const { cookie } of [b, c]) {
        await api("get", base(a.paper) + "/documents", cookie).expect(404);
        await ask(cookie, a.paper).expect(404);
        await download(cookie, a.paper, id!).expect(404);
      }
      // Nor through a paper of their own.
      await download(b.cookie, b.paper, id!).expect(404);
      const staff = await session((await account("STAFF")).id, true);
      for (const cookie of [owner, staff]) {
        await download(cookie, a.paper, id!).expect(403);
        await ask(cookie, a.paper).expect(403);
      }
      await api("get", `${base(a.paper)}/documents/${id}/file`).expect(401);
      await download(a.cookie, a.paper, a.paper).expect(404);
    });

    it.each(["subscription", "licence", "suspension"])(
      "ends with the %s, for finished documents and for those on their way",
      async (what) => {
        const a = await school();
        await ask(a.cookie, a.paper, [choice("KEY")]).expect(202);
        await worker.drain();
        const { id } = await one(a.cookie, a.paper, "KEY");
        await download(a.cookie, a.paper, id!).expect(200);
        await ask(a.cookie, a.paper, [choice("SOLUTIONS")]).expect(202);
        if (what === "subscription") await cancel(a.id);
        else if (what === "licence") await revoke(a.id, a.at.categoryId);
        else
          await api("post", `admin/institutions/${a.id}/suspend`, owner, { reason: "Test" }).expect(
            200,
          );
        printed = [];
        await worker.drain();
        expect(printed).toEqual([]);
        const waiting = await db.paperDocument.findFirstOrThrow({
          where: { paperId: a.paper, kind: "SOLUTIONS" },
        });
        expect(waiting).toMatchObject({
          status: "FAILED",
          problem: "access_ended",
          storageKey: null,
        });
        expect((await download(a.cookie, a.paper, id!)).status).toBeGreaterThanOrEqual(401);
        expect((await ask(a.cookie, a.paper)).status).toBeGreaterThanOrEqual(401);
      },
    );
  });

  describe("Failures", () => {
    it("tries again after a failure, a lost connection and a busy renderer, and counts only the first two", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      const row = () => db.paperDocument.findFirstOrThrow({ where: { paperId: a.paper } });
      for (const [status, attempts] of [
        [500, 1],
        [0, 2],
        [503, 2],
      ]) {
        answer = () => status;
        await due();
        await worker.drain();
        expect(await row()).toMatchObject({ status: "QUEUED", attempts, problem: null });
        // Not before its delay has passed.
        const asked = printed.length;
        await worker.drain();
        expect(printed).toHaveLength(asked);
      }
      answer = () => 200;
      await due();
      await worker.drain();
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "READY" });
    });

    it("waits without counting while the renderer is not running", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      await new Promise((done) => server.close(done));
      try {
        for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
          await due();
          await worker.drain();
        }
      } finally {
        await new Promise<void>((done) => server.listen(socket, done));
      }
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "WAITING" });
      await due();
      await worker.drain();
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "READY" });
    });

    it("gives up after a few attempts, and starts afresh when asked again", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      answer = () => 500;
      for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
        await due();
        await worker.drain();
      }
      expect(printed).toHaveLength(MAX_ATTEMPTS);
      const failed = await one(a.cookie, a.paper, "PAPER");
      expect(failed.status).toBe("FAILED");
      expect(failed.problem).toMatch(/Try again/);
      await download(a.cookie, a.paper, failed.id!).expect(404);
      answer = () => 200;
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      await worker.drain();
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({
        status: "READY",
        id: failed.id,
      });
    });

    it("lets no document that always fails hold up the others", async () => {
      const bad = await school({ title: "Poison" });
      const a = await school();
      const b = await school();
      // First in the queue, and it takes the renderer down with it.
      for (const s of [bad, a]) await ask(s.cookie, s.paper, [choice("PAPER")]).expect(202);
      answer = (html) => (html.includes("Poison") ? 0 : 200);
      await worker.drain();
      expect(printed[0]).toContain("Poison");
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "READY" });
      expect(await one(bad.cookie, bad.paper, "PAPER")).toMatchObject({ status: "WAITING" });
      for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
        await due();
        await worker.drain();
      }
      expect(await one(bad.cookie, bad.paper, "PAPER")).toMatchObject({ status: "FAILED" });
      expect(printed.filter((h) => h.includes("Poison"))).toHaveLength(MAX_ATTEMPTS);
      await ask(b.cookie, b.paper, [choice("PAPER")]).expect(202);
      await worker.drain();
      expect(await one(b.cookie, b.paper, "PAPER")).toMatchObject({ status: "READY" });
    });

    it("never prints a finished document again, whoever asks and whatever fails then", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("KEY")]).expect(202);
      await worker.drain();
      const row = () => db.paperDocument.findFirstOrThrow({ where: { paperId: a.paper } });
      const ready = await row();
      const path = join(media, ready.storageKey!);
      const bytes = readFileSync(path);
      answer = () => 500;
      await ask(a.cookie, a.paper, [choice("KEY")]).expect(202);
      await worker.drain();
      expect(printed).toHaveLength(1);
      expect(await row()).toEqual(ready);
      expect(readFileSync(path).equals(bytes)).toBe(true);
    });

    it("leaves no file behind of an attempt that failed or whose server stopped", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      const { id } = await db.paperDocument.findFirstOrThrow({ where: { paperId: a.paper } });
      const own = join(media, "documents", a.id);
      const stopped = (attempts: number) => {
        // A finished file without its row, and one that was still being written.
        mkdirSync(own, { recursive: true });
        for (let n = 1; n <= attempts; n++) writeFileSync(join(own, `${id}-${n}.pdf`), "%PDF-x");
        writeFileSync(join(own, ".upload-cut"), "%PD");
        utimesSync(join(own, ".upload-cut"), new Date(0), new Date(0));
        return db.paperDocument.update({
          where: { id },
          data: { status: "RUNNING", attempts, availableAt: new Date(0) },
        });
      };
      await stopped(2);
      answer = () => 500;
      await worker.drain();
      expect(readdirSync(own)).toEqual([]);
      await stopped(MAX_ATTEMPTS);
      await worker.drain();
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "FAILED" });
      expect(readdirSync(own)).toEqual([]);
      // Storage that refuses the file fails the attempt alone.
      answer = () => 200;
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      rmSync(own, { recursive: true });
      writeFileSync(own, "in the way");
      await worker.drain();
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "WAITING" });
      rmSync(own);
      await due();
      await worker.drain();
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "READY" });
      expect(readdirSync(own)).toEqual([`${id}-2.pdf`]);
    });

    it("does not repeat a document that can never be printed", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      answer = () => 422;
      await worker.drain();
      expect(printed).toHaveLength(1);
      expect((await one(a.cookie, a.paper, "PAPER")).problem).toMatch(/laid out/);
    });

    it("takes over the work of a server that stopped, and a late result changes nothing", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      let first = true;
      answer = async () => {
        if (first) {
          first = false;
          await held;
        }
        return 200;
      };
      const slow = worker.drain();
      while (printed.length < 1) await new Promise((r) => setTimeout(r, 10));
      // Its lease holds: nobody else takes the job.
      await worker.drain();
      expect(printed).toHaveLength(1);
      await due();
      await worker.drain();
      const ready = await db.paperDocument.findFirstOrThrow({ where: { paperId: a.paper } });
      expect(ready).toMatchObject({ status: "READY", attempts: 2 });
      release();
      await slow;
      expect(await db.paperDocument.findFirstOrThrow({ where: { paperId: a.paper } })).toEqual(
        ready,
      );
      // The late file is gone; the finished one is untouched.
      expect(readdirSync(join(media, "documents", a.id))).toEqual([`${ready.id}-2.pdf`]);
    });

    it("ignores a late failure while another server works on the document", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      const finish: ((status: number) => void)[] = [];
      answer = () => new Promise<number>((done) => finish.push(done));
      const slow = worker.drain();
      while (finish.length < 1) await new Promise((r) => setTimeout(r, 10));
      await due();
      const second = worker.drain();
      while (finish.length < 2) await new Promise((r) => setTimeout(r, 10));
      finish[0](422);
      await slow;
      const row = () => db.paperDocument.findFirstOrThrow({ where: { paperId: a.paper } });
      expect(await row()).toMatchObject({ status: "RUNNING", attempts: 2, problem: null });
      finish[1](200);
      await second;
      expect(await row()).toMatchObject({ status: "READY", attempts: 2 });
    });

    it("gives up on a document whose attempts all ended with their server", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("PAPER")]).expect(202);
      await db.paperDocument.updateMany({
        where: { paperId: a.paper },
        data: { status: "RUNNING", attempts: MAX_ATTEMPTS, availableAt: new Date(0) },
      });
      await worker.drain();
      expect(printed).toEqual([]);
      expect(await one(a.cookie, a.paper, "PAPER")).toMatchObject({ status: "FAILED" });
    });

    it("never serves a stored document that was changed or lost", async () => {
      const a = await school();
      await ask(a.cookie, a.paper, [choice("KEY")]).expect(202);
      await worker.drain();
      const { id } = await one(a.cookie, a.paper, "KEY");
      const { storageKey } = await db.paperDocument.findUniqueOrThrow({ where: { id: id! } });
      const path = join(media, storageKey!);
      const original = readFileSync(path);
      writeFileSync(path, Buffer.concat([original, Buffer.from("x")]));
      const damaged = await api("get", `${base(a.paper)}/documents/${id}/file`, a.cookie).expect(
        409,
      );
      expect(code(damaged)).toBe("document_unavailable");
      rmSync(path);
      await api("get", `${base(a.paper)}/documents/${id}/file`, a.cookie).expect(409);
      writeFileSync(path, original);
      await download(a.cookie, a.paper, id!).expect(200);
    });
  });

  it("limits how many documents of one institution can wait", async () => {
    const a = await school({ sets: 4 });
    const every = ["A", "B", "C", "D"].flatMap((s) =>
      ["PAPER", "SOLUTIONS", "KEY"].map((k) => choice(k, s)),
    );
    for (let waiting = 0; waiting < MAX_WAITING; waiting += every.length)
      await ask(a.cookie, waiting ? await a.create() : a.paper, every).expect(202);
    const next = await a.create();
    expect(code(await ask(a.cookie, next, [choice("KEY")]).expect(409))).toBe("too_many_documents");
    // Another institution is not affected.
    const b = await school();
    await ask(b.cookie, b.paper, [choice("KEY")]).expect(202);
    await worker.drain();
    await ask(a.cookie, next, [choice("KEY")]).expect(202);
  });

  it("keeps finished documents unchangeable in the database itself", async () => {
    const a = await school();
    const draft = await school({ finalize: false });
    await ask(a.cookie, a.paper, [choice("KEY")]).expect(202);
    await worker.drain();
    const { id } = await one(a.cookie, a.paper, "KEY");
    const update = (change: string) => `UPDATE paper_documents SET ${change} WHERE id = $1`;
    const insert = `INSERT INTO paper_documents (id, paper_id, institution_id, kind, set_label, requested_by_id)
      VALUES (gen_random_uuid(), $1, $2, 'PAPER', 'A', $3)`;
    await inRollback(async (client) => {
      for (const change of [
        "status = 'QUEUED'",
        "sha256 = repeat('0', 64)",
        "pages = 9",
        "set_label = 'B'",
      ])
        await expectRefused(client, update(change), /immutable/, [id]);
      await expectRefused(client, "DELETE FROM paper_documents WHERE id = $1", /denied/, [id]);
      // Only of a finalized paper, and only for the institution whose paper it is.
      for (const [paper, owns] of [
        [draft.paper, draft.id],
        [a.paper, draft.id],
      ])
        await expectRefused(client, insert, /belongs to a set/, [paper, owns, a.userId]);
    });
  });
});

describe("PDF documents without a renderer", () => {
  const { api, institution } = examFixture();
  it("says that this server makes none, and accepts no request", async () => {
    const a = await institution([]);
    const path = `institution/papers/${a.id}/documents`;
    const refused = await api("post", path, a.cookie, { documents: all }).expect(503);
    expect(body<{ code: string }>(refused).code).toBe("documents_unavailable");
  });
});
