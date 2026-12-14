# Academic taxonomy · Phase 2 proposal

[Client subject list](../../requirements/photon-exam/PHOTON_EXAM_REQUIREMENTS_V2.md#L24) · [Clarifications](../../requirements/photon-exam/CLIENT_CLARIFICATIONS.md) · [Physical keys](DATABASE_DESIGN.md)

## Catalogue coverage

| ExamCategory | Eligible subjects from client evidence | Context to validate |
|---|---|---|
| NEET | Physics, Chemistry, Biology | Competitive syllabus edition |
| JEE Main | Physics, Chemistry, Mathematics | Own pool and edition |
| JEE Advanced | Physics, Chemistry, Mathematics | Separate pool even where subject names match Main |
| KCET | Physics, Chemistry, Mathematics, Biology | Own pattern and source list |
| Foundation | Physics, Chemistry, Mathematics, Biology, Mental Ability | Classes 6–10, NCERT-based objective material |
| School Academics | Mathematics, Science, English, Hindi, Social Science, Kannada, Information Technology | Board, class and academic year |
| College Academics | Physics, Chemistry, Mathematics, Biology, Kannada, Hindi, English, Computer Science | Board or applicable authority, level and year |

Karnataka State Board and CBSE are named authorities. Obtain actual board-to-level offerings and current syllabi before activating academic paths. Treat Science, individual sciences, IT and Computer Science as distinct subjects. Hindi and Kannada can identify a subject or the language of any content. Bilingual presentation, college stages and school range remain open under RQ-05/12. No automatic cross-product of boards, levels and subjects.

## Placement graph

```mermaid
erDiagram
    ExamCategory ||--o{ SyllabusVersion : owns
    Board o|--o{ SyllabusVersion : governs
    AcademicLevel o|--o{ SyllabusVersion : qualifies
    SyllabusVersion ||--o{ Offering : permits
    Subject ||--o{ Offering : names
    Offering ||--o{ Chapter : groups
    Chapter ||--o{ Topic : contains
    ExamCategory ||--o{ QuestionBankItem : owns
    QuestionBankItem ||--o{ QuestionRevision : versions
    Offering ||--o{ QuestionRevision : places
    Chapter o|--o{ QuestionRevision : narrows
    Topic o|--o{ QuestionRevision : narrows
    QuestionRevision ||--o{ RevisionSource : cites
    QuestionSource ||--o{ RevisionSource : identifies
```

Reuse [ExamCategory and Subject](../../../database/prisma/schema.prisma#L702) with existing slugs, names and activation. One category ID is the pool key across a shared bank. A separate one-to-one pool table would duplicate that constraint. Course, product and Test catalogue joins remain discovery metadata. Administer boards, levels, offerings, sources, difficulty and academic labels as rows. Keep closed workflow states and supported scorer shapes under application control.

One edition binds a category, academic year, optional board and optional level. A multi-level competitive paper can select several explicitly permitted editions within one category through its blueprint sections. One offering pairs an edition and subject. A revision has one primary offering and optionally a chapter and topic. Count that primary path once toward allocations. Secondary cross-topic classification needs an explicit counting rule before adding a many-to-many relation.

## Changes and checks

1. A scoped administrator creates a draft edition. Require board and level where the configured programme calls for them. Validate an allowed subject list by creating explicit offerings. Reject ambiguous duplicate editions even when board or level is absent.
2. At activation, snapshot category, authority, stage and subject labels, freeze all descendants and publish a new selection path. An edition can be retired from new selection. Preserve codes, identifiers and historical labels. Changes to a shared catalogue label affect future editions.
3. A revision references its question and offering through the same category. Composite references constrain chapter to offering and topic to chapter. A topic requires a chapter. A full-depth path is required when the paper demands it. Source citations resolve to category-scoped catalogue entries. Source families can use common display labels across categories.
4. For a new year, clone the curriculum into a draft with new IDs. Explicitly review mappings. A carried-forward question retains its category and receives a new revision with the new placement. Freeze the old labels into past papers. Never infer equivalent curricula from identical chapter names.
5. Reject a KCET Physics item in a JEE Main paper, a valid topic under the wrong chapter and a source from a different pool. Test a retired subject against a new draft and a historical paper. Rehearse two administrators activating the same year and edition concurrently. Preserve earlier selection paths for audit.

Source policy remains open under RQ-14/22. NCERT is named for Foundation. PYQ filter labels such as AIIMS, AIPMT and IIT require attribution, verified scope and export rights. A listing in a reference UI supplies no license.
