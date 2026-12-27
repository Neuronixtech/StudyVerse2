-- Photon Exam Phase 7A: formulas that write a character by its number.
--
-- \char"0939 is plain text, so the list of characters accepted it, but it prints a letter
-- that papers may not have. Such a question now counts as one that papers cannot be
-- printed with. The question itself stays as it is.
--
-- The whole migration is one transaction.
BEGIN;

-- -----------------------------------------------------------------------------
-- Whether a formula uses \char or \@char. The same rule as BY_NUMBER in
-- backend/src/papers/printable.ts; a test compares the two. JSON writes a backslash as
-- two. The pattern reads a formula command by command, so that a line break (\\) before
-- the letters "char" is no such command. Quotation marks within text are escaped, so the
-- key "latex" is found alone.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "content_names_characters"(content jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT content::text ~ (
      '"latex": "(?:[^"\\]|\\[^\\]|\\\\(?:\\\\|\\[^\\]|[^"\\]))*'
   || '\\\\@?char(?![A-Za-z@])'
  )
$$;

CREATE OR REPLACE FUNCTION "question_printable"(revision uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT content_printable(q.content) AND NOT content_names_characters(q.content)
    FROM (
      SELECT jsonb_build_array(
               r.body,
               (SELECT jsonb_agg(o.body) FROM question_options o WHERE o.revision_id = r.id),
               p.title, p.body, s.answer, s.solution) AS content
        FROM question_revisions r
        LEFT JOIN question_passages p ON p.id = r.passage_id
        LEFT JOIN question_secrets s ON s.revision_id = r.id
       WHERE r.id = revision
    ) q
$$;

-- The questions published before. The trigger of the search rows decides their value.
UPDATE "question_search" SET "printable" = false
 WHERE "printable" AND NOT question_printable("revision_id");

COMMIT;
