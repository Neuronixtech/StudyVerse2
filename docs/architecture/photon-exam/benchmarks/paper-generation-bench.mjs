// Phase 6B: random selection over HTTP on the synthetic 500,000-question bank.
// DISPOSABLE databases only. From backend/, after `npm run build` and both loaders:
//   DATABASE_URL=<app role url> node ../docs/architecture/photon-exam/benchmarks/paper-generation-bench.mjs
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { monitorEventLoopDelay } from "node:perf_hooks";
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
const base = (await app.getUrl()) + "/api/v1/institution/papers/draws";
const db = app.get(PrismaService);

const [version] = await db.$queryRaw`SELECT id, category_id FROM syllabus_versions ORDER BY id LIMIT 1`;
const offerings = await db.offering.findMany({ where: { syllabusVersionId: version.id }, orderBy: { position: "asc" }, include: { chapters: { orderBy: { position: "asc" } } } });
const builders = [];
for (let i = 0; i < 25; i++) {
  const email = `bench-${randomUUID()}@example.test`;
  const by = "00000000-0000-4000-8000-000000000001";
  const user = await db.user.create({ data: { email, normalizedEmail: email, displayName: "Bench", emailVerifiedAt: new Date(), roles: { create: { role: { connect: { key: "INSTITUTION" } } } } } });
  await db.institution.create({ data: { name: "Bench", contactEmail: email, normalizedContactEmail: email, userId: user.id, createdById: by,
    periods: { create: { startsAt: new Date(Date.now() - 1e7), endsAt: new Date(Date.now() + 1e8), createdById: by } },
    grants: { create: { categoryId: version.category_id, grantedById: by } } } });
  const proof = randomBytes(32).toString("base64url");
  await db.userSession.create({ data: { userId: user.id, tokenHash: createHash("sha256").update(proof).digest("hex"), administrative: false, expiresAt: new Date(Date.now() + 36e5) } });
  builders.push("studyverse_session=" + proof);
}
async function call(path, sections, more = {}, cookie = builders[0]) {
  const started = performance.now();
  const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", origin, "x-studyverse-request": "1", cookie },
    body: JSON.stringify({ ...(path ? {} : { requestKey: randomUUID() }), categoryId: version.category_id, versionId: version.id, subjects: [], sections, ...more }) });
  const text = await response.text();
  if (!response.ok) throw new Error(response.status + " " + text.slice(0, 300));
  return { ms: performance.now() - started, bytes: text.length, body: JSON.parse(text) };
}
const S = (rules, questions = [], more = {}) => ({ questions, rules, ...more });
const mix = (E, M, H) => ({ count: E + M + H, difficulty: { EASY: E, MEDIUM: M, HARD: H } });
const [bio, phy, che] = offerings;
const chapter = bio.chapters[0].id;
const own = await db.questionSearch.findMany({ where: { chapterId: chapter, passageId: null }, take: 290, orderBy: { itemId: "asc" } });
const kept = own.map((q) => q.revisionId);
const eligible = await db.questionSearch.count({ where: { chapterId: chapter, difficulty: "HARD" } });
const cases = {
  "10 of a chapter (520 match)": [S([{ count: 10, chapterIds: [chapter] }])],
  "30 of a subject, 10/12/8 by difficulty": [S([{ ...mix(10, 12, 8), offeringId: bio.id }])],
  "90 in 3 sections: subject, format, difficulty": [bio, phy, che].map((o) => S([{ ...mix(9, 12, 9), offeringId: o.id, formats: ["SINGLE"] }])),
  "300 of the whole category (125,000 match)": [S([{ count: 300 }])],
  "300 in 10 sections, 50 rules, 150 requirements": Array.from({ length: 10 }, (_, s) => S(Array.from({ length: 5 }, (_, r) => ({ ...mix(2, 2, 2), chapterIds: [offerings[s % 6].chapters[(s * 5 + r) % 40].id] })))),
  "10 from a chapter that already gave 290": [S([{ count: 10, chapterIds: [chapter] }], kept)],
  "Rare: structure, exam and year in the category": [S([{ count: 10, structures: ["ASSERTION_REASON"], pyq: true, pyqExam: "NEET", pyqYear: 2023 }])],
  "Shortage: chapter, exam, year, hard": [S([{ ...mix(0, 0, 60), chapterIds: [chapter], pyq: true, pyqExam: "NEET", pyqYear: 2023 }])],
  "Shortage shared by two sections": [0, 1].map(() => S([{ ...mix(0, 0, eligible - 10), chapterIds: [chapter] }])),
  "Nearly every hard question of a chapter": [S([{ ...mix(0, 0, eligible - 25), chapterIds: [chapter] }])],
};
const pct = (list, p) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
const show = (n) => n.toFixed(0).padStart(5);
const loop = monitorEventLoopDelay({ resolution: 1 });
loop.enable();
console.log(`${"Draw".padEnd(52)}  p50   max ms   loop max ms   KB   outcome`);
for (const [name, sections] of Object.entries(cases)) {
  await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  await call("", sections);
  loop.reset();
  const runs = [];
  for (let i = 0; i < 15; i++) runs.push(await call("", sections));
  const o = runs.at(-1).body;
  for (const r of runs) { const all = r.body.sections.flatMap((s) => s.questions.map((q) => q.itemId)); if (new Set(all).size !== all.length) throw new Error("duplicate"); }
  const times = runs.map((r) => r.ms);
  console.log(`${name.padEnd(52)}${show(pct(times, 0.5))} ${show(Math.max(...times))}   ${show(loop.max / 1e6)}        ${show(runs.at(-1).bytes / 1024)}   ${o.state} ${o.shortages.map((s) => `${s.reason} ${s.available}/${s.requested}`).join()}`);
}
await db.$executeRaw`DELETE FROM auth_rate_buckets`;
for (const [name, sections] of [["Counts: one chapter rule", cases["10 of a chapter (520 match)"]], ["Counts: whole category", [S([{ count: 1 }])]], ["Counts: 50 rules", cases["300 in 10 sections, 50 rules, 150 requirements"]]]) {
  const times = [];
  for (let i = 0; i < 15; i++) times.push((await call("/availability", sections)).ms);
  console.log(`${name.padEnd(52)}${show(pct(times, 0.5))} ${show(Math.max(...times))}`);
}
const drawn = (await call("", cases["90 in 3 sections: subject, format, difficulty"])).body.sections[0].questions;
const one = drawn.filter((q) => !q.passageId);
{
  const times = [];
  for (let i = 0; i < 15; i++) times.push((await call("", [S([], drawn.map((q) => q.revisionId))], { replace: { section: 0, questions: [{ revisionId: one[i % one.length].revisionId, generationId: one[i % one.length].generationId }] } })).ms);
  console.log(`${"Replace one question by its rule".padEnd(52)}${show(pct(times, 0.5))} ${show(Math.max(...times))}`);
}
for (const n of [10, 25]) {
  await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  const started = performance.now();
  const times = (await Promise.all(builders.slice(0, n).map((c) => call("", cases["90 in 3 sections: subject, format, difficulty"], {}, c)))).map((r) => r.ms);
  console.log(`${`${n} institutions at once, 90 questions each`.padEnd(52)}${show(pct(times, 0.5))} ${show(Math.max(...times))}   all done in ${(performance.now() - started).toFixed(0)} ms`);
}
// Phase 6C: kept questions that count towards the rules, and a template of 300 questions.
{
  await db.$executeRaw`DELETE FROM auth_rate_buckets`;
  const time = async (name, work) => {
    await work();
    const times = [];
    for (let i = 0; i < 15; i++) { const started = performance.now(); await work(); times.push(performance.now() - started); }
    console.log(`${name.padEnd(52)}${show(pct(times, 0.5))} ${show(Math.max(...times))}`);
  };
  const send = async (path, body, method = "POST") => {
    const response = await fetch(base.replace("/papers/draws", "") + path, { method, headers: { "content-type": "application/json", origin, "x-studyverse-request": "1", cookie: builders[0] }, body: body && JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(response.status + " " + text.slice(0, 300));
    return JSON.parse(text);
  };
  const many = cases["300 in 10 sections, 50 rules, 150 requirements"];
  await time("300 of a chapter, 290 of them already there", async () => {
    const { body } = await call("", [S([{ count: 300, chapterIds: [chapter] }], kept)], { fill: true });
    if (body.sections[0].questions.length !== 10) throw new Error("fill");
  });
  const head = { title: "", instructions: "", marks: 100, negative: 0 };
  const by = "00000000-0000-4000-8000-000000000001";
  const blueprint = await db.examBlueprint.create({ data: { name: "Bench " + randomUUID(), categoryId: version.category_id, createdById: by } });
  const empty = { offeringId: null, chapterIds: [], topicIds: [], formats: [], structures: [], language: null, sources: [], pyq: null, pyqExam: null, pyqYear: null, difficulty: null };
  const draft = await db.blueprintVersion.create({ data: { blueprintId: blueprint.id, categoryId: version.category_id, versionId: version.id, number: 1, source: "Synthetic", subjects: [], minutes: 180, maximum: 30000, total: 30000, presented: 300, toAnswer: 300, createdById: by, editedById: by,
    sections: { create: many.map((s, position) => ({ position, ...head, title: "S" + position, rules: s.rules.map((r) => ({ ...empty, ...r })) })) } } });
  await db.blueprintVersion.update({ where: { id: draft.id }, data: { state: "PUBLISHED", digest: "0".repeat(64), publishedAt: new Date(), publishedById: by } });
  await time("Template preview: 300 questions, 50 rules", () => send("/blueprints/" + draft.id, undefined, "GET"));
  await time("Whole-template check: 300 questions, 50 rules", async () => {
    if ((await send(`/blueprints/${draft.id}/availability`)).state !== "SELECTED") throw new Error("supply");
  });
  const { sections } = (await call("", many, { fill: true })).body;
  const paper = { categoryId: version.category_id, versionId: version.id, title: "Bench", subtitle: "", instructions: "", subjects: [], minutes: 180, maximum: 30000,
    sections: many.map((s, i) => ({ ...head, title: "S" + i, rules: s.rules, questions: sections[i].questions.map(({ revisionId, generationId }) => ({ revisionId, generationId })) })) };
  const { id, changes } = await send("/papers", { ...paper, blueprintVersionId: draft.id, expectedEdit: 0 });
  if (changes.length) throw new Error("changes " + changes);
  let edit = 1;
  await time("Save a template paper with 300 questions", async () => ({ edit } = await send("/papers/" + id, { ...paper, expectedEdit: edit }, "PUT")));
}
await app.close();
