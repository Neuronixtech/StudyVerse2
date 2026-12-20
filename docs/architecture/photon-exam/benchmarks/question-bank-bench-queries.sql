-- Representative question bank queries, as the services build them, on the synthetic data.
\set ON_ERROR_STOP on
\pset pager off
SELECT array_agg(id ORDER BY name) AS cats FROM exam_categories WHERE name LIKE 'Bench %' \gset
SELECT ('{' || (SELECT id FROM exam_categories WHERE name = 'Bench 1') || ',' || (SELECT id FROM exam_categories WHERE name = 'Bench 2') || '}') AS licensed \gset
SELECT c.id AS chapter FROM chapters c JOIN syllabus_versions v ON v.id = c.syllabus_version_id
 JOIN exam_categories e ON e.id = v.category_id WHERE e.name = 'Bench 1' ORDER BY c.id LIMIT 1 \gset
SELECT id AS bcat FROM exam_categories WHERE name = 'Bench 1' \gset

\echo '== I1 institution: count, two licensed categories, no filters'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT count(*)::int FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[]);

\echo '== I2 institution: first page, newest first'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.revision_id, s.search_text FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 ORDER BY s.published_at DESC, s.item_id DESC LIMIT 20 OFFSET 0;

\echo '== I3 institution: deep page (offset 10000, the maximum)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.revision_id FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 ORDER BY s.published_at DESC, s.item_id DESC LIMIT 20 OFFSET 10000;

\echo '== I4 institution: chapter + difficulty + format'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.revision_id FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 AND s.chapter_id = :'chapter'::uuid AND s.difficulty = ANY('{HARD}'::text[]) AND s.format = ANY('{SINGLE,MULTIPLE}'::text[])
 ORDER BY s.published_at DESC, s.item_id DESC LIMIT 20;

\echo '== I5 institution: facet counts (difficulty x format)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.difficulty, s.format, count(*)::int FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 GROUP BY s.difficulty, s.format;

\echo '== I6 institution: PYQ exam + year'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.revision_id FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 AND s.pyq_keys @> ARRAY['pair:NEET|2020']::text[] ORDER BY s.published_at DESC, s.item_id DESC LIMIT 20;

\echo '== I7 institution: rare word search (prefix)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.revision_id FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 AND to_tsvector('simple', s.search_text) @@ to_tsquery('simple', 'word1234:* & term77:*')
 ORDER BY s.published_at DESC, s.item_id DESC LIMIT 20;

\echo '== I8 institution: common word search (matches every row)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT count(*) FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 AND to_tsvector('simple', s.search_text) @@ to_tsquery('simple', 'photosynthesis:*');

\echo '== I9 institution: structure filter'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.revision_id FROM question_search s WHERE s.category_id = ANY(:'licensed'::uuid[])
 AND s.structures @> '{ASSERTION_REASON}'::text[] ORDER BY s.published_at DESC, s.item_id DESC LIMIT 20;

\echo '== P1 Phase 6 preparation: constrained random sample by sample_key (chapter, 10 questions)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT s.item_id FROM question_search s WHERE s.category_id = :'bcat'::uuid AND s.chapter_id = :'chapter'::uuid
 AND s.sample_key >= 1073741824 ORDER BY s.sample_key LIMIT 10;

\echo '== A1 admin: count, all non-archived'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT count(*)::int FROM question_bank_items i JOIN question_revisions h ON h.id = i.head_revision_id
 WHERE i.cohort = 'PHOTON' AND NOT i.is_archived;

\echo '== A2 admin: first page, recently changed, one category'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT i.id FROM question_bank_items i JOIN question_revisions h ON h.id = i.head_revision_id
 WHERE i.cohort = 'PHOTON' AND NOT i.is_archived AND i.category_id = :'bcat'::uuid
 ORDER BY i.updated_at DESC, i.id DESC LIMIT 20 OFFSET 0;

\echo '== A3 admin: status DRAFT (none exist) across everything'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT i.id FROM question_bank_items i JOIN question_revisions h ON h.id = i.head_revision_id
 WHERE i.cohort = 'PHOTON' AND NOT i.is_archived AND h.state = 'DRAFT'
 ORDER BY i.updated_at DESC, i.id DESC LIMIT 20;

\echo '== A4 admin: word search'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT i.id FROM question_bank_items i JOIN question_revisions h ON h.id = i.head_revision_id
 WHERE i.cohort = 'PHOTON' AND NOT i.is_archived
 AND to_tsvector('simple', h.search_text) @@ to_tsquery('simple', 'word1234:*')
 ORDER BY i.updated_at DESC, i.id DESC LIMIT 20;

\echo '== A5 admin: PYQ year via sources'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT i.id FROM question_bank_items i JOIN question_revisions h ON h.id = i.head_revision_id
 WHERE i.cohort = 'PHOTON' AND NOT i.is_archived
 AND EXISTS (SELECT 1 FROM question_sources s WHERE s.revision_id = h.id AND s.kind = 'PYQ' AND s.exam_year = 2020)
 ORDER BY i.updated_at DESC, i.id DESC LIMIT 20;

\echo '== H1 hydrate a page: 20 revisions with options (one query each, as Prisma issues them)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY ON)
SELECT o.* FROM question_options o WHERE o.revision_id IN (SELECT revision_id FROM question_search ORDER BY published_at DESC LIMIT 20);

SELECT pg_size_pretty(pg_total_relation_size('question_search')) AS search_size,
       pg_size_pretty(pg_total_relation_size('question_revisions')) AS revisions_size,
       pg_size_pretty(pg_database_size(current_database())) AS database_size;
