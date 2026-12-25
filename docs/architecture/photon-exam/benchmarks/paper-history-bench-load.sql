-- Phase 6E: use of the synthetic 500,000-question bank by institutions. Run after
-- question-bank-bench-load.sql and paper-generation-bench-load.sql, as a superuser on a
-- DISPOSABLE database only: triggers, foreign keys included, are bypassed for speed.
--
-- Institution 1 is very active: 600 finalized papers of 90 questions over three years, all in
-- one category (54,000 uses). It also used all but 20 questions of one chapter this month.
-- Institutions 2 to 200 each finalized 60 papers of 90 questions over two years.
\set ON_ERROR_STOP on
SET session_replication_role = replica;
SET synchronous_commit = off;

CREATE TEMP TABLE edition AS
SELECT id AS version_id, category_id, syllabus_id FROM syllabus_versions ORDER BY id LIMIT 1;
UPDATE syllabi SET starts_on = current_date - 200, ends_on = current_date + 164 WHERE id = (SELECT syllabus_id FROM edition);
CREATE TEMP TABLE bank AS
SELECT row_number() OVER (ORDER BY sample_key, item_id) - 1 AS n, item_id, revision_id
  FROM question_search JOIN edition ON syllabus_version_id = version_id AND question_search.category_id = edition.category_id;
CREATE UNIQUE INDEX ON bank (n);
ANALYZE bank;

INSERT INTO users (id, email, normalized_email, display_name, updated_at)
SELECT md5('user' || i)::uuid, 'used-' || i || '@example.test', 'used-' || i || '@example.test', 'Bench', now() FROM generate_series(1, 200) i;
INSERT INTO institutions (id, name, contact_email, normalized_contact_email, user_id, created_by_id, updated_at)
SELECT md5('inst' || i)::uuid, 'Used ' || i, 'used-' || i || '@example.test', 'used-' || i || '@example.test', md5('user' || i)::uuid,
       '00000000-0000-4000-8000-000000000001'::uuid, now() FROM generate_series(1, 200) i;

CREATE TEMP TABLE paper AS
SELECT i, p, overlay(overlay(md5('paper' || i || ':' || p) placing '4' from 13) placing '8' from 17)::uuid AS id,
       now() - (CASE WHEN i = 1 THEN interval '3 years' ELSE interval '2 years' END) * (p::float / CASE WHEN i = 1 THEN 600 ELSE 60 END) AS used_at
  FROM generate_series(1, 200) i, LATERAL generate_series(1, CASE WHEN i = 1 THEN 600 ELSE 60 END) p
UNION ALL SELECT 1, 601, overlay(overlay(md5('chapter') placing '4' from 13) placing '8' from 17)::uuid, now() - interval '5 days';
INSERT INTO exam_papers (id, institution_id, category_id, version_id, title, status, finalized_at, finalized_by_id, subjects, presented, total, created_at, updated_at)
SELECT p.id, md5('inst' || i)::uuid, category_id, version_id, 'Paper ' || i || '-' || p, 'FINAL', used_at, md5('user' || i)::uuid, '{}', 90, 9000, used_at, used_at
  FROM paper p, edition;
-- Every paper takes 90 neighbours from a pseudo-random place, so papers overlap a little.
INSERT INTO question_usages (paper_id, item_id, revision_id, institution_id, used_at)
SELECT p.id, b.item_id, b.revision_id, md5('inst' || p.i)::uuid, p.used_at
  FROM paper p, generate_series(0, 89) k,
       LATERAL (SELECT * FROM bank WHERE n = (abs(hashtext(p.id::text))::bigint + k * 7) % (SELECT count(*) FROM bank)) b
 WHERE p.p <= 600;
INSERT INTO question_usages (paper_id, item_id, revision_id, institution_id, used_at)
SELECT p.id, s.item_id, s.revision_id, md5('inst1')::uuid, p.used_at
  FROM paper p, LATERAL (
    SELECT item_id, revision_id FROM question_search
     WHERE chapter_id = (SELECT c.id FROM chapters c JOIN offerings o ON o.id = c.offering_id, edition
                          WHERE o.syllabus_version_id = version_id ORDER BY o.position, c.position LIMIT 1)
     ORDER BY sample_key OFFSET 20) s
 WHERE p.p = 601;

SET session_replication_role = origin;
VACUUM (ANALYZE) question_usages, exam_papers;
SELECT 'uses', count(*) FROM question_usages UNION ALL
SELECT 'uses of institution 1', count(*) FROM question_usages WHERE institution_id = md5('inst1')::uuid UNION ALL
SELECT 'different questions it used', count(DISTINCT item_id) FROM question_usages WHERE institution_id = md5('inst1')::uuid UNION ALL
SELECT 'questions of the category', count(*) FROM bank;
