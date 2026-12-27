# Phase 7A · Readiness for PDF documents

An assessment of 26 December 2026, on the code of Phase 6E with [institution branding](INSTITUTION_BRANDING_REPORT.md). No part of PDF generation has been built.

**Result.** The data for all three documents is complete, frozen and correctly numbered. Four things are missing: a way to draw PDFs, fonts for Hindi and Kannada, a protected way to read answers for an institution's own papers, and storage with background generation for the documents. All are part of building Phase 7A.

**Update, 26 December 2026.** The client's four sample PDFs have been supplied and inspected page by page. Chromium in an isolated container is approved, subject to validation of its resources and security. The approach, the measurements and the open points are in the [implementation instructions](CLAUDE_IMPLEMENTATION.md#phase-7a-approach--approved-26-december-2026).

**Update, after the merge of Phase 6 and branding.** Phase 7A is built and approved: see the [report](PDF_DOCUMENTS_PHASE_7A_REPORT.md). Documents are in English only, by decision of the project owner, so the points below about fonts for Hindi and Kannada no longer apply.

## 1. What each requirement finds today

| Requirement | State | What the code shows |
|---|---|---|
| A4 question paper without PYQ years | Data ready | The frozen paper contains no source, exam or year. A year typed into the text of a question would still be printed. |
| Detailed solutions | Data ready, access missing | A question can be published only with a detailed solution. The database refuses to change it afterwards. |
| Answer key only | Data ready, access missing | Every format except descriptive must have an answer. Answers refer to stable option IDs, and the frozen paper keeps the order of options, so letters can be worked out safely. |
| Numbering in sets A to D | Ready | The frozen paper holds one numbering map for each set. Papers from Phase 6D have one set in their own order. |
| Mathematics and chemistry | Ready on screen, not for PDF | Every formula is checked with KaTeX and its chemistry extension when a question is saved. KaTeX produces HTML, so a PDF tool must be able to lay out HTML and CSS, or formulas need a second renderer. |
| Hindi, Kannada and English | Not ready | The text is stored as Unicode with its language. The bundled interface font covers Latin only, and the server images contain only that font and the ones for formulas. Screens depend on the fonts of each device. |
| Pictures, diagrams, tables, passages | Data ready | All are part of the frozen paper or immutable. Pictures used only in solutions are not available to institutions yet. |
| Earlier question revisions | Ready | A paper names the exact revisions. They, their answers and their pictures stay after a correction or withdrawal. |
| Branding and logo | Ready | Name, exact logo version and footer are frozen with the paper. A damaged logo is reported, never replaced. |
| Secure generation, storage, download | Partly ready | Private storage, backup and access checks exist and can be used again. There is no record of documents, no background worker and no isolated renderer. |

## 2. Before work starts

### How PDFs are drawn: decided

The first option was approved on 26 December 2026 and is recorded in ADR-10.

| Option | For | Against |
|---|---|---|
| **Chromium in its own container (approved)** | Uses the existing paper layout and KaTeX as they are. Lays out Hindi and Kannada correctly when their fonts are installed. | A large image. It needs up to 1.4 GB of memory for the largest documents. |
| Typesetting program, such as Typst or LaTeX | Excellent page breaks, less memory | All question content, formulas and chemistry need a second renderer that could differ from the preview |
| PDF library in the API | No new container | No formulas, and complex scripts and tables would have to be built by hand |

The API container is limited to 768 MB and one processor, and its file system is read-only. A browser should not run inside it. The renderer's own container has no access to the internet or the database. The API hands it finished pages with embedded pictures and receives a PDF.

**The server's free memory must be checked** before this is deployed. It was not checked for this assessment.

### Sample documents: supplied

The client's samples cover the question paper, the solutions, the answer key and the classroom PDF. They contain real branding and questions, so they stay outside the repository.

## 3. To be built first in Phase 7A

1. **Reading answers for an institution's own finalized papers.** Today only the Owner and Staff with `question.answers.read` can read answers. The new operation must accept only a finalized paper of the signed-in institution, with an active subscription and category. It reads the exact revisions that the paper names, records each access, and never sends answers to the browser as data.
2. **Fonts.** Bundle one Latin, one Devanagari and one Kannada font with an open licence, in the renderer and on screen, so that the preview and the PDF agree. Test conjuncts, vowel signs, and Hindi or Kannada words inside formulas.
3. **Document records.** One row for each paper, set and kind of document, with status, checksum, versions of layout, renderer and fonts, and the institution. A finished document never changes.
4. **Background generation.** A paper of 300 questions with four sets has up to twelve documents. They need a queue that survives a restart, a limit for each institution, retries, and progress on screen.
5. **Checks while generating.** Compare every picture with its recorded checksum. Logos are compared already. Question pictures are compared only by the backup check. If anything is missing, the document fails with a clear message.
6. **Storage and download.** Keep documents in the private media storage, without expiry, and include them in backup and integrity checks. Check access at every download.

## 4. Smaller decisions, with a proposed answer

| Question | Proposal |
|---|---|
| What does the answer key show for a descriptive question? | "See solutions", because such a question may have no short answer. |
| What if question text itself contains a year? | Print it, and later warn authors in the editor when the text of a PYQ question names a year. |
| What do documents of papers from before the branding decision show? | What was frozen with them: the old footer and no logo. |
| Is a document stored, or drawn at each download? | Stored after the first time, so that a later download is identical. |

The order of work is in the [implementation instructions](CLAUDE_IMPLEMENTATION.md#phase-7a-approach--approved-26-december-2026).
