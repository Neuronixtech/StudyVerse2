import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { unprintable } from "../papers/paper-language.js";
import { setsOf } from "../papers/paper-sets.js";
import type { StoredSnapshot } from "../papers/paper-snapshot.js";
import type { ContentDoc } from "../questions/question-content.js";
import type { Answer, Format } from "../questions/question-rules.js";
import { answerText, correctOptions, letter } from "./document-answers.js";
import { Unprintable } from "./document-problems.js";
import {
  blankNumbers,
  contentHtml,
  escape,
  picturesOf,
  type ImageSize,
  type Pictures,
  type Place,
} from "./document-content.js";

/** The version of everything below. Increase it with any change to what is printed. */
export const LAYOUT_VERSION = 1;

export const KINDS = ["PAPER", "SOLUTIONS", "KEY"] as const;
export type Kind = (typeof KINDS)[number];
/** What the PDFs call themselves. */
export const KIND_NAME: Record<Kind, string> = {
  PAPER: "Question paper",
  SOLUTIONS: "Solutions",
  KEY: "Answer key",
};

type Content = {
  format: Format;
  body: ContentDoc;
  options: { id: string; body: ContentDoc }[];
  left: { id: string; body: ContentDoc }[];
  right: { id: string; body: ContentDoc }[];
};
type Passage = { title: string; body: ContentDoc };
type Question = {
  revisionId: string;
  passageId: string | null;
  offeringId: string;
  marks: number | null;
  content: Content | null;
};
export type Secrets = ReadonlyMap<string, { answer: Answer | null; solution: ContentDoc | null }>;

const FORMAT_NAME: Record<Format, string> = {
  SINGLE: "MCQ",
  MULTIPLE: "Multiple correct",
  NUMERICAL: "Numerical",
  BLANK: "Fill in the blanks",
  MATCH: "Match the following",
  DESCRIPTIVE: "Descriptive",
};

/** The paper's sections with the questions, and so the numbers, of one of its sets. */
export function arranged(paper: StoredSnapshot, label: string) {
  const set = setsOf(paper).find((s) => s.label === label);
  // Written by the finalization of the paper, from content that was checked when it was saved.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const all = paper.sections.flatMap((s) => s.questions) as unknown as Question[];
  if (!set || set.order.length !== all.length) throw new Error("The paper has no such set.");
  let at = 0;
  return paper.sections.map((s) => {
    const first = at + 1;
    const numbers = set.order.slice(at, (at += s.questions.length));
    return {
      ...s,
      questions: numbers.map((n, i) => ({ ...all[n - 1], number: first + i })),
    };
  });
}
type Arranged = ReturnType<typeof arranged>[number];

const passageOf = (paper: StoredSnapshot, id: string) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  paper.passages[id] as unknown as Passage | undefined;

/** Every picture the document prints, with its size and place. Pictures of answers and
 * solutions only when the document has those. */
export function usedPictures(paper: StoredSnapshot, kind: Kind, secrets: Secrets) {
  const uses: { assetId: string; size: ImageSize; place: Place }[] = [];
  const add = (doc: ContentDoc | null | undefined, place: Place) => {
    if (doc) uses.push(...picturesOf(doc).map((p) => ({ ...p, place })));
  };
  if (kind === "KEY") return uses;
  for (const id of Object.keys(paper.passages)) add(passageOf(paper, id)?.body, "text");
  for (const { content, revisionId } of arranged(paper, "A").flatMap((s) => s.questions)) {
    add(content?.body, "text");
    for (const o of content?.options ?? []) add(o.body, "option");
    for (const o of [...(content?.left ?? []), ...(content?.right ?? [])]) add(o.body, "option");
    if (kind !== "SOLUTIONS") continue;
    const secret = secrets.get(revisionId);
    add(secret?.solution, "text");
    if (secret?.answer?.kind === "descriptive") add(secret.answer.guide, "text");
  }
  return uses;
}

// ----- Words ----------------------------------------------------------------------------

/**
 * Whether a finished page has a character that would be printed as an empty box. KaTeX's
 * own fonts have a few signs that only its commands write, so those are permitted here. A
 * test renders every command of KaTeX, and fails when a new version writes another one.
 */
export const printsBoxes = (html: string) =>
  unprintable(
    html.replace(
      / alt="[^"]*"|[\ue000-\uf8ff\u23b0\u23b1\u24c8\u29b5\u2a5e\u2ac5\u2ac6\u2acb\u2acc]/g,
      "",
    ),
  );

const points = (minor: number) => String(minor / 100);
const marksText = (minor: number) => `${points(minor)} ${minor === 100 ? "mark" : "marks"}`;
const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const longDate = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const duration = (minutes: number) =>
  [
    minutes >= 60 && counted(Math.floor(minutes / 60), "hour"),
    minutes % 60 && counted(minutes % 60, "minute"),
  ]
    .filter(Boolean)
    .join(" ");

/** True when a question carries other marks than its section announces. */
const ownMarks = (s: Arranged) => s.questions.some((q) => q.marks !== null && q.marks !== s.marks);

/** How a section is answered and scored, as on screen. */
function sectionRule(s: Arranged) {
  const n = s.questions.length;
  const k = Math.min(s.answerCount ?? n, n);
  const answer =
    k < n
      ? `Answer any ${k} of ${n} questions`
      : n === 1
        ? "Answer the question"
        : `Answer all ${n} questions`;
  return [
    answer,
    ownMarks(s) ? "marks are shown beside each question" : `${marksText(s.marks)} each`,
    ...(s.negative > 0 ? [`${marksText(s.negative)} deducted for a wrong answer`] : []),
  ].join(" \u00b7 ");
}

/** "Physics - Section A ( MCQ )": the subject unless the title already names it. */
function sectionTitle(paper: StoredSnapshot, s: Arranged, index: number) {
  const title = s.title.trim() || "Section " + (index + 1);
  const subject = paper.version.offerings.find((o) => o.id === s.offeringId)?.label;
  const named = subject && !title.toLowerCase().includes(subject.toLowerCase());
  const formats = new Set(s.questions.flatMap((q) => (q.content ? [q.content.format] : [])));
  const [only] = formats.size === 1 ? formats : [];
  const format = only && !title.toLowerCase().includes(FORMAT_NAME[only].toLowerCase());
  return (named ? `${subject} - ` : "") + title + (format ? ` ( ${FORMAT_NAME[only]} )` : "");
}

// ----- Pages ----------------------------------------------------------------------------

function header(paper: StoredSnapshot, kind: Kind, set: string) {
  const several = setsOf(paper).length > 1;
  const used = new Set(paper.sections.flatMap((s) => s.questions.map((q) => q.offeringId)));
  const subjects = paper.version.offerings
    .filter((o) =>
      paper.subjects.length ? paper.subjects.includes(o.id) : !used.size || used.has(o.id),
    )
    .map((o) => o.label);
  const facts = [
    paper.examDate && ["Date", longDate.format(new Date(paper.examDate + "T00:00:00Z"))],
    paper.minutes && ["Time", duration(paper.minutes)],
    ["Maximum marks", points(paper.maximum ?? paper.total)],
  ].flatMap((f) => (f ? [`<span><b>${f[0]}</b> : ${escape(f[1])}</span>`] : []));
  return `<header><h1>${escape(paper.institutionName)}</h1>
<div class="titles"><p><b>Subjects</b> : ${escape(subjects.join(", "))}</p>
<div><p><b>${escape(paper.title)}</b></p>${paper.subtitle ? `<p>${escape(paper.subtitle)}</p>` : ""}${kind === "SOLUTIONS" ? "<p><b>( Solutions )</b></p>" : ""}</div>
<p class="set">${several ? `<b>Set ${set}</b>` : ""}</p></div>
${kind === "PAPER" ? `<div class="facts">${facts.join("")}</div>` : ""}</header>`;
}

function columns(content: Content, pictures: Pictures) {
  const side = (list: Content["left"], i: number, name: (i: number) => string) =>
    list[i] ? `<b>${name(i)})</b> <div>${contentHtml(list[i].body, pictures, "option")}</div>` : "";
  const rows = Array.from(
    { length: Math.max(content.left.length, content.right.length) },
    (_, i) =>
      `<tr><td><div class="entry">${side(content.left, i, letter)}</div></td><td><div class="entry">${side(content.right, i, (n) => String(n + 1))}</div></td></tr>`,
  );
  return `<div data-fit><div><table class="table match"><thead><tr><th>Column I</th><th>Column II</th></tr></thead><tbody>${rows.join("")}</tbody></table></div></div>`;
}

function questionHtml(
  q: Arranged["questions"][number],
  pictures: Pictures,
  marks: string,
  secret?: { answer: Answer | null; solution: ContentDoc | null },
) {
  const { content } = q;
  if (!content) throw new Error("A question of the paper has no content.");
  const right = correctOptions(secret?.answer ?? null);
  const options = content.options.map(
    (o, i) =>
      `<li${right.has(o.id) ? ' class="right"' : ""}><b>${letter(i)})</b><div data-fit><div>${contentHtml(o.body, pictures, "option")}</div></div></li>`,
  );
  const note =
    content.format === "MULTIPLE" && !secret
      ? "<p><em>One or more options may be correct.</em></p>"
      : "";
  const question = `<div class="question"><p class="number">${q.number}.</p><div class="text">${marks ? `<p class="marks">[${marks}]</p>` : ""}${contentHtml(content.body, pictures, "text", blankNumbers(content.body))}${content.format === "MATCH" ? columns(content, pictures) : ""}${options.length ? `<ol class="options" data-columns="4 2 1">${options.join("")}</ol>` : ""}${note}</div></div>`;
  if (!secret) return `<li>${question}</li>`;
  const text = answerText(content, secret.answer);
  // Stored only if there is something in it, so the heading never stands alone.
  const guide =
    secret.answer?.kind === "descriptive" && secret.answer.guide
      ? `<h3>Marking Guide :</h3>${contentHtml(secret.answer.guide, pictures)}`
      : "";
  if (!secret.solution) throw new Error("A question of the paper has no solution.");
  return `<li>${question}<section class="solution"><h3>Solution :${text === null ? "" : ` (Correct Answer: ${escape(text)} )`}</h3>${contentHtml(secret.solution, pictures)}${guide}</section></li>`;
}

/** Consecutive questions that share a passage stay together, below it. */
function questionsHtml(paper: StoredSnapshot, s: Arranged, pictures: Pictures, secrets?: Secrets) {
  const out: string[] = [];
  const own = !secrets && ownMarks(s);
  for (let i = 0; i < s.questions.length; i++) {
    const { passageId, number } = s.questions[i];
    if (passageId && s.questions[i - 1]?.passageId !== passageId) {
      const passage = passageOf(paper, passageId);
      if (!passage) throw new Error("The paper has no such passage.");
      let last = i;
      while (s.questions[last + 1]?.passageId === passageId) last++;
      const which =
        last > i
          ? `<p class="lead">Read the passage and answer questions ${number} ${last > i + 1 ? "to" : "and"} ${s.questions[last].number}.</p>`
          : "";
      out.push(
        `<li class="passage">${which}<p class="lead">${escape(passage.title)}</p>${contentHtml(passage.body, pictures)}</li>`,
      );
    }
    const q = s.questions[i];
    const secret = secrets?.get(q.revisionId);
    if (secrets && !secret) throw new Error("A question of the paper has no answer.");
    out.push(questionHtml(q, pictures, own ? marksText(q.marks ?? s.marks) : "", secret));
  }
  return `<ul class="questions">${out.join("")}</ul>`;
}

/** The grid of a section: ten narrow cells in a row for letters, fewer for longer answers. */
function keyHtml(s: Arranged, secrets: Secrets) {
  const answers = s.questions.map((q) => {
    const secret = secrets.get(q.revisionId);
    if (!q.content || !secret) throw new Error("A question of the paper has no answer.");
    return { number: q.number, text: answerText(q.content, secret.answer) ?? "See solutions" };
  });
  const letters = answers.every((a) => a.text.length === 1);
  const across = Math.min(10, answers.length);
  const wide = (answers.at(-1)?.number ?? 0) > 99;
  return `<ol class="key" ${letters ? `style="width:${across * (wide ? 44 : 39)}pt" data-columns="${across}"` : 'data-columns="8 6 5 4 3 2 1"'}>${answers.map((a) => `<li>${a.number} - ${escape(a.text)}</li>`).join("")}</ol>`;
}

let mathStyles: string | undefined;
/** KaTeX's own styles with its fonts embedded: a document loads nothing. */
function katexStyles() {
  if (mathStyles) return mathStyles;
  const folder = dirname(createRequire(import.meta.url).resolve("katex/dist/katex.min.css"));
  mathStyles = readFileSync(join(folder, "katex.min.css"), "utf8").replace(
    /src:url\((fonts\/[\w-]+\.woff2)\) format\("woff2"\)[^;}]*/g,
    (_, file: string) =>
      `src:url(data:font/woff2;base64,${readFileSync(join(folder, file)).toString("base64")}) format("woff2")`,
  );
  if (/url\((?!data:)/.test(mathStyles)) throw new Error("A font of KaTeX is not embedded.");
  return mathStyles;
}

/** Measured in the client's sample PDFs: see CLAUDE_IMPLEMENTATION.md, Phase 7A. */
const STYLES = `
@page { size: A4; margin: 14.25pt 14.25pt 24pt; @bottom-center { content: counter(page); font: 12pt "Liberation Serif"; vertical-align: top; padding-top: 4pt; } }
* { box-sizing: border-box; }
body { --page-width: 566.75pt; margin: 0; color: #000; font: 12pt/15pt "Liberation Serif", "DejaVu Sans", "DejaVu Math TeX Gyre", serif; overflow-wrap: break-word; orphans: 2; widows: 2; }
p, h1, h2, h3, ul, ol, figure { margin: 0; padding: 0; }
.frame { position: fixed; inset: 0; border: .75pt solid #000; }
.watermark { position: fixed; z-index: -1; left: 50%; top: 50%; width: 300pt; height: 300pt; transform: translate(-50%, -50%); object-fit: contain; opacity: .2; }
.sheet { width: 100%; border-spacing: 0; table-layout: fixed; }
.sheet > * > tr > td { padding: 0; }
.sheet > thead td, .sheet > tfoot td { height: 6pt; }
header { margin: 0 3pt; padding: 0 3pt 8pt; border-bottom: 1.5pt solid #000; text-align: center; }
h1 { font-size: 19.5pt; line-height: 23pt; }
.titles { display: grid; grid-template-columns: 1fr minmax(auto, 60%) 1fr; column-gap: 8pt; margin-top: 5pt; }
.titles > :first-child { text-align: left; }
.titles > .set { text-align: right; }
.titles > div > p + p { margin-top: 3pt; }
.facts { display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 24pt; margin-top: 6pt; }
.instructions { margin: 6pt 6pt 0; white-space: pre-line; break-inside: auto; }
.instructions b { display: block; break-after: avoid; }
.section { margin: 5pt 3pt 8pt; border-bottom: 1.5pt solid #000; padding-bottom: 5pt; text-align: center; break-inside: avoid; break-after: avoid; }
.questions + .section, .key + .section { margin-top: 12pt; border-top: 1.5pt solid #000; padding-top: 5pt; }
h2 { display: inline-block; border: .75pt solid #000; padding: 4pt; font-size: 13.5pt; line-height: 16pt; text-decoration: underline; }
.section p { margin-top: 4pt; }
.section .note { text-align: left; white-space: pre-line; padding: 0 3pt; }
.key-of .section { border-bottom: 0; margin-bottom: 0; }
.questions, .options, .key { list-style: none; }
.questions > li { margin: 0 16pt 9pt 3pt; }
.question { display: grid; grid-template-columns: 24pt minmax(0, 1fr); break-inside: avoid; }
.number { font-family: "Liberation Sans"; white-space: nowrap; }
.text { text-align: justify; }
.text > * + *, .solution > * + *, .passage > * + *, [data-fit] > div > * + * { margin-top: 5pt; }
.marks { float: right; margin: 0 0 0 8pt !important; font-weight: bold; }
.marks + * { margin-top: 0 !important; }
.options { display: grid; grid-template-columns: repeat(var(--columns, 1), minmax(0, 1fr)); gap: 6pt 8pt; margin-top: 7pt !important; text-align: left; }
.options > li { display: flex; gap: 5pt; min-width: 0; }
.options > li > b, .entry > b { font-weight: normal; }
.options > li > div { flex: 1; min-width: 0; }
.options > .right > b { color: #008000; }
.measuring > * { position: absolute; width: max-content; }
.measuring > li > div { flex: none !important; }
.measuring p { white-space: nowrap; }
.passage { border: .75pt solid #000; padding: 5pt 6pt; margin-left: 5pt !important; text-align: justify; }
.lead { font-weight: bold; break-after: avoid; }
.lead + .lead { margin-top: 2pt; }
.solution { margin: 5pt 0 0 18pt; text-align: justify; }
.solution h3 { font-size: 12pt; text-align: left; break-after: avoid; }
.table { width: 100%; border-collapse: collapse; }
.table th, .table td { border: .75pt solid #000; padding: 2.5pt 4pt; text-align: left; vertical-align: top; }
.table tr { break-inside: avoid; }
.match td, .match th { width: 50%; }
.entry { display: flex; gap: 5pt; }
.text ul:not(.options), .solution ul, .passage ul { padding-left: 18pt; }
.text ol:not(.options), .solution ol, .passage ol { padding-left: 20pt; }
figure { break-inside: avoid; }
figure img { display: block; max-width: 100%; }
figcaption { font-size: 10.5pt; line-height: 13pt; margin-top: 2pt; text-align: left; }
.blank { display: inline-block; min-width: 48pt; border-bottom: .75pt solid #000; line-height: 12pt; text-align: center; font-size: 10pt; }
.katex { font-size: 1em; }
.katex .text { font-family: KaTeX_Main, "Liberation Serif", serif; }
.katex-display { margin: 0; break-inside: avoid; }
.katex-display, .katex-display > .katex { text-align: left; }
[data-fit] { min-width: 0; }
.key { display: grid; grid-template-columns: repeat(var(--columns, 1), minmax(0, 1fr)); width: 540pt; margin: 8pt auto; text-align: center; }
.key > li { border: .75pt solid #000; margin: 0 -.75pt -.75pt 0; padding: 4.125pt 1pt; break-inside: avoid; }
.key.measuring > li { padding: 4.125pt 5pt; }
.footer { margin: 12pt 3pt 0; border-top: .75pt solid #000; padding-top: 5pt; text-align: center; font-size: 10.5pt; }
`;

export type DocumentInput = {
  paper: StoredSnapshot;
  kind: Kind;
  set: string;
  /** For the answer key and the solutions only: a question paper is made without them. */
  secrets?: Secrets;
  pictures: Pictures;
  /** The frozen logo, embedded, if the paper has one. */
  logo?: string;
};

/** One finished document: complete, without scripts, and asking for nothing. */
export function documentHtml({ paper, kind, set, secrets, pictures, logo }: DocumentInput) {
  if ((kind === "PAPER") !== (secrets === undefined))
    throw new Error("Answers belong to the answer key and the solutions, and to nothing else.");
  if (!paper.logo !== !logo) throw new Error("The logo is not the one the paper was frozen with.");
  const several = setsOf(paper).length > 1;
  const sections = arranged(paper, set).map((s, i) => {
    const details =
      kind === "PAPER"
        ? `<p>${sectionRule(s)}</p>${s.instructions ? `<p class="note">${escape(s.instructions)}</p>` : ""}`
        : "";
    const questions =
      kind === "KEY" && secrets ? keyHtml(s, secrets) : questionsHtml(paper, s, pictures, secrets);
    return `<div class="section"><h2>${escape(sectionTitle(paper, s, i))}</h2>${details}</div>${questions}`;
  });
  const title = [paper.title, several && "Set " + set, KIND_NAME[kind]].filter(Boolean).join(" - ");
  const instructions =
    kind === "PAPER" && paper.instructions
      ? `<div class="instructions"><b>General instructions</b>${escape(paper.instructions)}</div>`
      : "";
  const content = `${header(paper, kind, set)}${instructions}${sections.join("")}${paper.footer ? `<p class="footer">${escape(paper.footer)}</p>` : ""}`;
  // Refused before a paper is finalized. This keeps empty boxes off paper whatever happened.
  if (printsBoxes(content))
    throw new Unprintable("not_english", "The paper has text that cannot be printed");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:"><title>${escape(title)}</title><style>${katexStyles()}${STYLES}</style></head><body><div class="frame"></div>${logo ? `<img class="watermark" src="${logo}" alt="">` : ""}<table class="sheet" role="presentation"><thead><tr><td></td></tr></thead><tfoot><tr><td></td></tr></tfoot><tbody><tr><td${kind === "KEY" ? ' class="key-of"' : ""}>${content}</td></tr></tbody></table></body></html>`;
}
