-- Synthetic question bank for query-plan benchmarking on a DISPOSABLE database only.
-- Triggers (including FK triggers) are bypassed for loading speed; rows are built consistent.
\set ON_ERROR_STOP on
SET session_replication_role = replica;
SET synchronous_commit = off;

INSERT INTO users (id, email, normalized_email, display_name, updated_at)
VALUES ('00000000-0000-4000-8000-000000000001', 'bench@example.test', 'bench@example.test', 'Bench', now());

CREATE TEMP TABLE cats AS
SELECT gen_random_uuid() AS id, n FROM generate_series(1, 4) n;
INSERT INTO exam_categories (id, name, slug, updated_at) SELECT id, 'Bench ' || n, 'bench-' || n, now() FROM cats;
CREATE TEMP TABLE subj AS SELECT gen_random_uuid() AS id, n FROM generate_series(1, 6) n;
INSERT INTO subjects (id, name, slug, updated_at) SELECT id, 'Subject ' || n, 'bench-subject-' || n, now() FROM subj;
CREATE TEMP TABLE prog AS SELECT gen_random_uuid() AS id, c.id AS category_id, c.n FROM cats c;
INSERT INTO academic_programmes (id, category_id, updated_at) SELECT id, category_id, now() FROM prog;
CREATE TEMP TABLE syl AS SELECT gen_random_uuid() AS id, p.id AS programme_id, p.category_id, p.n FROM prog p;
INSERT INTO syllabi (id, programme_id, category_id, academic_year, name, updated_at)
SELECT id, programme_id, category_id, '2026-27', 'Bench syllabus ' || n, now() FROM syl;
CREATE TEMP TABLE ver AS SELECT gen_random_uuid() AS id, s.id AS syllabus_id, s.category_id, s.n FROM syl s;
INSERT INTO syllabus_versions (id, syllabus_id, category_id, edition, state, labels, activated_at, updated_at)
SELECT id, syllabus_id, category_id, 1, 'ACTIVE', '{}'::jsonb, now(), now() FROM ver;
CREATE TEMP TABLE off AS
SELECT gen_random_uuid() AS id, v.id AS version_id, v.category_id, s.id AS subject_id, s.n AS pos
FROM ver v CROSS JOIN subj s;
INSERT INTO offerings (id, syllabus_version_id, category_id, subject_id, label, position, updated_at)
SELECT id, version_id, category_id, subject_id, 'Subject ' || pos, pos, now() FROM off;
CREATE TEMP TABLE chap AS
SELECT gen_random_uuid() AS id, o.id AS offering_id, o.version_id, o.category_id, g AS pos
FROM off o CROSS JOIN generate_series(1, 40) g;
INSERT INTO chapters (id, offering_id, syllabus_version_id, code, name, position, updated_at)
SELECT id, offering_id, version_id, 'CH-' || pos, 'Chapter ' || pos, pos, now() FROM chap;
CREATE TEMP TABLE top AS
SELECT gen_random_uuid() AS id, c.id AS chapter_id, c.version_id, g AS pos FROM chap c CROSS JOIN generate_series(1, 5) g;
INSERT INTO topics (id, chapter_id, syllabus_version_id, code, name, position, updated_at)
SELECT id, chapter_id, version_id, 'T-' || pos, 'Topic ' || pos, pos, now() FROM top;

-- 500,000 published questions spread across 960 chapters and 4,800 topics.
CREATE TEMP TABLE chap_n AS SELECT row_number() OVER (ORDER BY id) - 1 AS k, * FROM chap;
CREATE TEMP TABLE q AS
SELECT gen_random_uuid() AS item_id, gen_random_uuid() AS revision_id, c.category_id, c.version_id, c.offering_id,
       c.id AS chapter_id,
       (SELECT t.id FROM top t WHERE t.chapter_id = c.id AND t.pos = 1 + (g % 5)) AS topic_id,
       (ARRAY['SINGLE','SINGLE','SINGLE','MULTIPLE','NUMERICAL','BLANK','MATCH','DESCRIPTIVE'])[1 + (g % 8)] AS format,
       (ARRAY['EASY','MEDIUM','MEDIUM','HARD'])[1 + (g / 7 % 4)] AS difficulty,
       (ARRAY['en','en','en','en','hi','kn'])[1 + (g / 3 % 6)] AS language,
       CASE WHEN g % 10 = 0 THEN ARRAY['STATEMENT'] WHEN g % 17 = 0 THEN ARRAY['ASSERTION_REASON'] ELSE ARRAY[]::text[] END AS structures,
       CASE WHEN g % 3 = 0 THEN 2015 + (g % 11) END AS pyq_year,
       'word' || (g % 2000) || ' term' || (g % 997) || ' common photosynthesis ' || md5(g::text) AS search_text,
       now() - (g || ' seconds')::interval AS published_at,
       g
FROM generate_series(0, 499999) g
JOIN chap_n c ON c.k = g % 960;

INSERT INTO question_bank_items (id, cohort, category_id, created_by_id, current_revision_id, head_revision_id, updated_at, created_at)
SELECT item_id, 'PHOTON', category_id, '00000000-0000-4000-8000-000000000001', revision_id, revision_id, published_at, published_at FROM q;

INSERT INTO question_revisions (id, item_id, category_id, number, state, syllabus_version_id, offering_id, chapter_id, topic_id,
  format, structures, difficulty, language, body, search_text, digest, submitted_at, approved_by_id, approved_at,
  published_by_id, published_at, author_id, editor_id, updated_at, created_at)
SELECT revision_id, item_id, category_id, 1, 'PUBLISHED', version_id, offering_id, chapter_id, topic_id,
  format, structures, difficulty, language,
  jsonb_build_object('v', 1, 'blocks', jsonb_build_array(jsonb_build_object('kind', 'paragraph', 'children',
    jsonb_build_array(jsonb_build_object('kind', 'text', 'text', search_text))))),
  search_text, md5(search_text) || md5(item_id::text), published_at, '00000000-0000-4000-8000-000000000001', published_at,
  '00000000-0000-4000-8000-000000000001', published_at, '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000001', published_at, published_at
FROM q;

INSERT INTO question_options (revision_id, id, side, position, body)
SELECT q.revision_id, gen_random_uuid(), 'CHOICE', p, '{"v":1,"blocks":[{"kind":"paragraph","children":[{"kind":"text","text":"Option"}]}]}'::jsonb
FROM q CROSS JOIN generate_series(0, 3) p WHERE q.format IN ('SINGLE', 'MULTIPLE');

INSERT INTO question_secrets (revision_id, answer, solution)
SELECT revision_id, '{"v":1,"kind":"descriptive"}'::jsonb, '{"v":1,"blocks":[]}'::jsonb FROM q;

INSERT INTO question_sources (id, revision_id, position, kind, exam_name, exam_year)
SELECT gen_random_uuid(), revision_id, 0, 'PYQ', CASE WHEN g % 2 = 0 THEN 'NEET' ELSE 'JEE Main' END, pyq_year
FROM q WHERE pyq_year IS NOT NULL;

INSERT INTO question_search (item_id, revision_id, category_id, syllabus_version_id, offering_id, chapter_id, topic_id,
  format, structures, difficulty, language, pyq_keys, search_text, sample_key, published_at)
SELECT item_id, revision_id, category_id, version_id, offering_id, chapter_id, topic_id, format, structures, difficulty,
  language,
  CASE WHEN pyq_year IS NULL THEN ARRAY[]::text[] ELSE
    ARRAY['exam:' || CASE WHEN g % 2 = 0 THEN 'NEET' ELSE 'JEE Main' END, 'year:' || pyq_year,
          'pair:' || CASE WHEN g % 2 = 0 THEN 'NEET' ELSE 'JEE Main' END || '|' || pyq_year] END,
  search_text, (hashtext(item_id::text) & 2147483647), published_at
FROM q;

SET session_replication_role = origin;

SELECT 'items', count(*) FROM question_bank_items UNION ALL
SELECT 'revisions', count(*) FROM question_revisions UNION ALL
SELECT 'options', count(*) FROM question_options UNION ALL
SELECT 'search', count(*) FROM question_search;
