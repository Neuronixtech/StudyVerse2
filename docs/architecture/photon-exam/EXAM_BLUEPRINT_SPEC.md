# Versioned examination blueprints · Phase 2 proposal

[Client sample and open questions](../../requirements/photon-exam/PHOTON_EXAM_REQUIREMENTS_V2.md#L85) · [Database](DATABASE_DESIGN.md) · [Generation](EXAM_GENERATION_SPEC.md)

## Configuration

Blueprint is a category-owned named exam pattern. BlueprintVersion binds an edition, exam type, academic year, approved authority or source, general instructions, duration, navigation policy, scoring defaults and attainable marks. Resolve level and board from the edition. BlueprintSection is an ordered tree of sections and subsections. A leaf binds an offering for its subject and syllabus. Allow additional editions only when explicitly listed in the version's scope, sharing category and compatible year/board. Preserve labels at approval.

Each leaf records presented and required counts, compulsory IDs or groups where relevant, allowed response formats, structure, theory/numerical subdivision, difficulty, chapter/topic and PYQ quotas, optional selection convention and mark overrides. Represent quotas as typed predicates with minimum and maximum and a declared axis. Distinguish a partition such as three difficulty buckets from overlapping predicates such as difficult and PYQ. Reference relational academic IDs and validate all configured paths at approval under the root lock. Pin a canonical digest of all sections, rules and referenced labels.

Draft → reviewed → approved → retired. Authorized blueprint administrators edit with expected revision. Record approval actor and evidence. Seal the version and children together. Create a successor to change a rule. Retirement prevents new use while older versions remain readable. Manual papers can supply an equivalent explicit rule manifest before a reusable blueprint exists.

## Illustrative first PUC unit test

December 2026, 90 minutes, 35 marks, based on the [annotated response](../../requirements/photon-exam/Notes_261206_214722.pdf), pages 8–9. This is a validation fixture pending confirmation.

| Leaf | Presented | Required | Per counted answer | Maximum |
|---|---:|---:|---:|---:|
| A · MCQ | 5 | 5 | 1 | 5 |
| A · Blanks | 3 | 3 | 1 | 3 |
| B | 4 | 2 | 3 inferred | 6 |
| C | 4 | 2 | 3 | 6 |
| D · Theory | 4 | 2 | 5 | 10 |
| D · Numerical | 2 | 1 | 5 | 5 |
| Total | 22 | 15 | | 35 |

Part B prints 2 × 3 = 6. Confirm the inferred three marks, actual formats, year, subject and governing board before activation. The sample provides no universal Karnataka State Board, CBSE or competitive scoring rule. Confirm current authority templates, prescribed instructions, chapter weights, partial credit, penalties, optional excess handling, per-section timing, revisit policy, numerical tolerance and language variants under RQ-05/09/12. Descriptive slots are print-only.

## Validation algorithm

1. Require a rooted ordered acyclic forest within the version, unique sibling positions and valid leaf offerings. Aggregate children once. Parent summaries must equal child totals. Reject empty assessed leaves and invalid or overlapping compulsory groups.
2. Require 0 ≤ compulsory ≤ required ≤ presented at each leaf, positive total required and at most 300 presented answerable items across the paper. Count passage children separately provisionally. Validate disjoint quota sums, then solve overlapping constraints jointly against eligible inventory when generating.
3. Resolve complete signed marking rules and optional selection method. For uniform marks multiply required by attainable credit. For unequal marks compute the highest legal total respecting compulsory items, alternatives and section caps. Reject ambiguous or unfair choice maxima until approved. Validate displayed total against the computed maximum using exact decimals. A negative penalty never increases attainable marks.
4. Validate positive duration and a single explicit timing model. For section timing require positive budgets, feasible navigation and a declared transition on expiry. Reject conflicting parent and child timers. Flatten timed leaves into runner sections with frozen parent labels and order. The global close always caps delivery.
5. At paper freeze validate the selected revisions against every constraint. At online publication reject unknown rules, missing typed keys, unsupported evaluators or descriptive items. Test wrong-year paths, inconsistent totals, insufficient inventory, optional oversubmission and preservation after blueprint changes.
