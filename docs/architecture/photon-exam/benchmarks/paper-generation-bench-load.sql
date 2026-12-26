-- Phase 6B additions to the synthetic 500,000-question bank. Run after
-- question-bank-bench-load.sql, on a DISPOSABLE database only.
-- About one question in ten joins a shared passage of two to five questions, all in one
-- chapter. Two passages in three keep one format and difficulty; the rest are mixed, so
-- narrow rules meet passages they cannot use whole.
\set ON_ERROR_STOP on
SET session_replication_role = replica;
SET synchronous_commit = off;

CREATE TEMP TABLE member AS
WITH numbered AS (
  SELECT revision_id, item_id, category_id, chapter_id, format, difficulty,
         row_number() OVER (PARTITION BY chapter_id ORDER BY sample_key) AS n
    FROM question_search
), chosen AS (
  SELECT *, n / 50 AS block,
         row_number() OVER (PARTITION BY chapter_id, n / 50,
           CASE WHEN (n / 50) % 3 = 0 THEN '' ELSE format || difficulty END ORDER BY n) AS k,
         count(*) OVER (PARTITION BY chapter_id, n / 50,
           CASE WHEN (n / 50) % 3 = 0 THEN '' ELSE format || difficulty END) AS size,
         CASE WHEN (n / 50) % 3 = 0 THEN '' ELSE format || difficulty END AS kind
    FROM numbered
), largest AS (
  SELECT DISTINCT ON (chapter_id, block) chapter_id, block, kind
    FROM chosen ORDER BY chapter_id, block, size DESC, kind
)
SELECT c.revision_id, c.item_id, c.category_id, c.k AS position,
       md5(c.chapter_id::text || c.block)::uuid AS passage_id
  FROM chosen c JOIN largest USING (chapter_id, block, kind)
 WHERE c.k <= 2 + c.block % 4;

INSERT INTO question_passages (id, family_id, number, category_id, title, body, created_by_id)
SELECT DISTINCT passage_id, passage_id, 1, category_id, 'Bench passage', '{"v":1,"blocks":[]}'::jsonb,
       '00000000-0000-4000-8000-000000000001'::uuid
  FROM member;
UPDATE question_revisions r SET passage_id = m.passage_id, passage_order = m.position
  FROM member m WHERE m.revision_id = r.id;
UPDATE question_search s SET passage_id = m.passage_id FROM member m WHERE m.revision_id = s.revision_id;
UPDATE question_search SET source_kinds = ARRAY['PYQ'] WHERE cardinality(pyq_keys) > 0;
UPDATE question_search SET source_kinds = ARRAY['TEXTBOOK'] WHERE cardinality(pyq_keys) = 0 AND sample_key % 5 = 0;

SET session_replication_role = origin;
VACUUM (ANALYZE) question_search, question_revisions, question_passages;
SELECT 'questions in passages', count(passage_id) FROM question_search UNION ALL
SELECT 'passages', count(*) FROM question_passages;
