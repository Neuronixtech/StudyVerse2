// Phase 6E: leaving out used questions, over HTTP, on the synthetic 500,000-question bank.
// DISPOSABLE databases only. From backend/, after `npm run build` and the three loaders:
//   DATABASE_URL=<app role url> node ../docs/architecture/photon-exam/benchmarks/paper-history-bench.mjs
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const at = (path) => import(pathToFileURL(process.cwd() + "/" + path).href);
const { NestFactory } = createRequire(process.cwd() + "/package.json")("@nestjs/core");
const { AppModule } = await at("dist/app.module.js");
const { APP_CREATE_OPTIONS, configureApp } = await at("dist/app.setup.js");
const { loadConfig } = await at("dist/config/app-config.js");
const { PrismaService } = await at("dist/database/prisma.service.js");
const origin = "http://localhost:3100";
const config = loadConfig({
  NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: process.env.DATABASE_URL, AUTH_PUBLIC_ORIGIN: origin,
  AUTH_AUDIT_KEY: "c".repeat(64), AUTH_SMTP_URL: "smtp://localhost:1", AUTH_MAIL_FROM: "bench@example.test", AUTH_TERMS_VERSION: "bench",
});
const app = await NestFactory.create(AppModule.forRoot(config), { ...APP_CREATE_OPTIONS, logger: false });
configureApp(app, config);
await app.listen(0, "127.0.0.1");
const base = (await app.getUrl()) + "/api/v1/institution";
const db = app.get(PrismaService);
const by = "00000000-0000-4000-8000-000000000001";
const id = (name) => createHash("md5").update(name).digest("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");

const [version] = await db.$queryRaw`SELECT id, category_id FROM syllabus_versions ORDER BY id LIMIT 1`;
const place = { categoryId: version.category_id, versionId: version.id };
const offerings = await db.offering.findMany({ where: { syllabusVersionId: version.id }, orderBy: { position: "asc" }, include: { chapters: { orderBy: { position: "asc" } } } });
/** Gives an institution of the loader a subscription and a session. */
async function signIn(i) {
  const [institutionId, userId] = [id("inst" + i), id("user" + i)];
  if (!(await db.institutionCategoryGrant.count({ where: { institutionId } }))) {
    await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date(), roles: { create: { role: { connect: { key: "INSTITUTION" } } } } } });
    await db.institution.update({ where: { id: institutionId }, data: {
      periods: { create: { startsAt: new Date(Date.now() - 1e7), endsAt: new Date(Date.now() + 1e9), createdById: by } },
      grants: { create: { categoryId: version.category_id, grantedById: by } } } });
  }
  const proof = randomBytes(32).toString("base64url");
  await db.userSession.create({ data: { userId, tokenHash: createHash("sha256").update(proof).digest("hex"), administrative: false, expiresAt: new Date(Date.now() + 36e5) } });
  return "studyverse_session=" + proof;
}
const cookies = [];
for (let i = 1; i <= 25; i++) cookies.push(await signIn(i));
async function call(path, body, cookie = cookies[0], method = body ? "POST" : "GET") {
  const started = performance.now();
  const response = await fetch(base + path, { method, headers: { "content-type": "application/json", origin, "x-studyverse-request": "1", cookie }, body: body && JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) throw new Error(path + " " + response.status + " " + text.slice(0, 300));
  return { ms: performance.now() - started, body: JSON.parse(text) };
}
const previous = (await db.examPaper.findMany({ where: { institutionId: id("inst1") }, orderBy: { finalizedAt: "desc" }, skip: 1, take: 50, select: { id: true } })).map((p) => p.id);
const POLICIES = {
  ALL: undefined,
  DAYS_30: { policy: "DAYS_30", paperIds: [] },
  YEAR: { policy: "YEAR", paperIds: [] },
  "50 papers": { policy: "PAPERS", paperIds: previous },
  USED: { policy: "USED", paperIds: [] },
};
const S = (rules, questions = [], more = {}) => ({ questions, rules, ...more });
const mix = (E, M, H) => ({ count: E + M + H, difficulty: { EASY: E, MEDIUM: M, HARD: H } });
const [bio, phy, che] = offerings;
// All but 20 questions of the first chapter were used five days ago.
const spent = bio.chapters[0].id;
const chapter = bio.chapters[1].id;
const draw = (sections, more = {}) => (reuse) => call("/papers/draws", { requestKey: randomUUID(), ...place, subjects: [], sections, ...more, ...(reuse && { reuse }) });
const count = (sections) => (reuse) => call("/papers/draws/availability", { ...place, subjects: [], sections, ...(reuse && { reuse }) });
const browse = (filters) => (reuse) =>
  call("/question-bank/questions?" + new URLSearchParams({ ...place, limit: "20", ...filters, ...(reuse && { reusePolicy: reuse.policy, ...(reuse.paperIds.length && { reusePaperIds: reuse.paperIds.join() }) }) }));
const three = [bio, phy, che].map((o) => S([{ ...mix(9, 12, 9), offeringId: o.id, formats: ["SINGLE"] }]));
const many = Array.from({ length: 10 }, (_, s) => S(Array.from({ length: 5 }, (_, r) => ({ ...mix(2, 2, 2), chapterIds: [offerings[s % 6].chapters[2 + (s * 5 + r) % 38].id] }))));
const own = (await db.questionSearch.findMany({ where: { offeringId: phy.id, passageId: null }, take: 300, orderBy: { itemId: "asc" } })).map((q) => q.revisionId);
const cases = {
  "Draw 10 of a chapter": draw([S([{ count: 10, chapterIds: [chapter] }])]),
  "Draw 10 of a chapter with 20 unused questions": draw([S([{ count: 10, chapterIds: [spent] }])]),
  "Draw 90 in 3 sections": draw(three),
  "Draw 300 of the whole category": draw([S([{ count: 300 }])]),
  "Draw 300 in 10 sections, 50 rules": draw(many),
  "Replace one of 300 questions": draw([S([], own)], { replace: { section: 0, questions: [{ revisionId: own[0], generationId: null }] } }),
  "Counts for one chapter": count([S([{ count: 1, chapterIds: [chapter] }])]),
  "Counts for the whole category": count([S([{ count: 1 }])]),
  "Browse a chapter, 20 a page": browse({ offeringId: bio.id, chapterId: chapter }),
  "Browse the whole category, first page": browse({}),
  "Uses of the 300 questions of a draft": (reuse) => call("/papers/usage", { ...place, reuse: reuse ?? { policy: "ALL", paperIds: [] }, questions: own }),
};
const pct = (list, p) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
const show = (n) => n.toFixed(0).padStart(4);
console.log("Median / slowest ms of 15 requests, for an institution with 54,501 uses");
console.log("".padEnd(48) + Object.keys(POLICIES).map((p) => p.padStart(13)).join(""));
for (const [name, run] of Object.entries(cases)) {
  let line = name.padEnd(48);
  for (const reuse of Object.values(POLICIES)) {
    await db.$executeRaw`DELETE FROM auth_rate_buckets`;
    await run(reuse);
    const times = [];
    let last;
    for (let i = 0; i < 15; i++) times.push((last = await run(reuse)).ms);
    if (last.body.state && last.body.state !== "SELECTED") line += `${last.body.shortages[0].reason} `;
    line += `${show(pct(times, 0.5))} /${show(Math.max(...times))}`.padStart(13);
  }
  console.log(line);
}
for (const n of [10, 25]) {
  await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  const started = performance.now();
  const times = (await Promise.all(cookies.slice(0, n).map((c) => call("/papers/draws", { requestKey: randomUUID(), ...place, subjects: [], sections: three, reuse: POLICIES.USED }, c)))).map((r) => r.ms);
  console.log(`${`${n} institutions at once, 90 questions, USED`.padEnd(48)}${show(pct(times, 0.5))} /${show(Math.max(...times))}   all done in ${(performance.now() - started).toFixed(0)} ms`);
}
// Three sets of 300 questions: preview, shuffle, and finalizing with the choice checked again.
{
  await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  // Ten sections of 30 questions of one subject each: a chapter would run out of unused ones.
  const large = Array.from({ length: 10 }, (_, s) => S([{ count: 30, offeringId: offerings[s % 6].id }]));
  const times = { save: [], preview: [], shuffle: [], finalize: [] };
  for (let i = 0; i < 12; i++) {
    const drawn = (await draw(large)(POLICIES.USED)).body;
    const sections = large.map((s, n) => ({ title: "S" + n, instructions: "", marks: 100, negative: 0, rules: s.rules, questions: drawn.sections[n].questions.map(({ revisionId, generationId }) => ({ revisionId, generationId })) }));
    const saved = await call("/papers", { ...place, title: "Bench " + i, subtitle: "", instructions: "", subjects: [], minutes: 180, sections, setCount: 4, reuse: POLICIES.USED, expectedEdit: 0 });
    const shuffled = await call(`/papers/${saved.body.id}/shuffle`, { expectedEdit: 1 });
    const read = await call("/papers/" + saved.body.id);
    if (read.body.sets.length !== 4) throw new Error("sets");
    const done = await call(`/papers/${saved.body.id}/finalize`, { expectedEdit: 2, digest: read.body.digest });
    times.save.push(saved.ms); times.shuffle.push(shuffled.ms); times.preview.push(read.ms); times.finalize.push(done.ms);
  }
  for (const [name, list] of Object.entries(times)) console.log(`${`300 questions in 4 sets: ${name}`.padEnd(48)}${show(pct(list, 0.5))} /${show(Math.max(...list))}`);
}
await app.close();
