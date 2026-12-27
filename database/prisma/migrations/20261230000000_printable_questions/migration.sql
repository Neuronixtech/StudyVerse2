-- Photon Exam Phase 7A: which published questions papers can be printed with. Additive only.
--
-- Papers are printed in English. Random selection, the counts of available questions and
-- the question picker leave out what cannot be printed, so the search row of a question
-- says whether it can. The bank keeps every question in every language: nothing is
-- removed or changed but the new column.
--
-- The whole migration is one transaction.
BEGIN;

-- AlterTable
ALTER TABLE "question_search" ADD COLUMN "printable" BOOLEAN NOT NULL DEFAULT false;

-- -----------------------------------------------------------------------------
-- Whether content has only characters that papers can be printed with. The same list as
-- PRINTABLE in backend/src/papers/printable.ts; a test compares the two. The description
-- of a picture ("alt") is not printed. Quotation marks within text are escaped in JSON,
-- so the pattern finds that key alone.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "content_printable"(content jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT regexp_replace(content::text, '"alt": "([^"\\]|\\.)*"', '', 'g') !~ (
      '[^\u0009-\u000a\u000d\u0020-\u007e\u00a0-\u02e9\u02ec-\u0377\u037a-\u037f\u0384-\u038a'
   || '\u038c\u038e-\u03a1\u03a3-\u03e1\u03f0-\u03ff\u0485-\u0486\u0e3f\u10fb\u1d00-\u1d2a'
   || '\u1d2c-\u1d77\u1d79-\u1dca\u1dfe-\u1efb\u1f00-\u1f15\u1f18-\u1f1d\u1f20-\u1f45'
   || '\u1f48-\u1f4d\u1f50-\u1f57\u1f59\u1f5b\u1f5d\u1f5f-\u1f7d\u1f80-\u1fb4\u1fb6-\u1fc4'
   || '\u1fc6-\u1fd3\u1fd6-\u1fdb\u1fdd-\u1fef\u1ff2-\u1ff4\u1ff6-\u1ffe\u2000-\u204e'
   || '\u2050-\u2059\u205b-\u2064\u2066-\u2071\u2074-\u208e\u2090-\u209c\u20a0-\u20b5'
   || '\u20b8-\u20ba\u20bd\u20bf\u20d0-\u20d8\u20db-\u20df\u20e1\u20e4-\u20e6\u20e8-\u20f0'
   || '\u2100-\u2149\u214b\u214d-\u214e\u2150-\u2185\u2189\u2190-\u2311\u2318-\u2319'
   || '\u231c-\u232c\u2373-\u2375\u237a\u237d\u2387\u2394\u239b-\u23ae\u23b2-\u23b5\u23b7'
   || '\u23ce-\u23d0\u23dc-\u23e1\u23e3\u23e5\u23e8\u2422-\u2423\u2460-\u2469\u2500-\u269c'
   || '\u269e-\u26b8\u26c0-\u26c3\u26e2\u2701-\u2704\u2706-\u2709\u270c-\u2727\u2729-\u274b'
   || '\u274d\u274f-\u2752\u2756\u2758-\u275e\u2761-\u2794\u2798-\u27af\u27b1-\u27be\u27c2'
   || '\u27c5-\u27c6\u27d8-\u27de\u27e0-\u27e3\u27e6-\u27eb\u27ee-\u27ff\u2906-\u2907'
   || '\u290a-\u290b\u2940-\u2941\u2983-\u2984\u29ce-\u29d5\u29eb\u29fa-\u29fb\u2a00-\u2a06'
   || '\u2a09\u2a0c-\u2a1c\u2a2f\u2a3f\u2a6a-\u2a6b\u2a7d-\u2aa0\u2aae-\u2aba\u2af9-\u2afa'
   || '\u2b00-\u2b1a\u2b1f-\u2b24\u2b31\u2b33\u2b53-\u2b54\u2c60-\u2c77\u2c79-\u2c7f'
   || '\u2e17-\u2e18\u2e1f\u2e22-\u2e25\u2e2e\u4dc0-\u4dff\ua708-\ua72b\ua730-\ua741'
   || '\ua746-\ua74b\ua74e-\ua753\ua756-\ua757\ua764-\ua767\ua780-\ua783\ua788-\ua78e'
   || '\ua790-\ua791\ua7a0-\ua7aa\ua7f8-\ua7ff\ufb00-\ufb06\ufe00-\ufe0f\ufe20-\ufe23\ufeff'
   || '\U0001d173-\U0001d17a\U0001d300-\U0001d356\U0001d400-\U0001d454\U0001d456-\U0001d49c'
   || '\U0001d49e-\U0001d49f\U0001d4a2\U0001d4a5-\U0001d4a6\U0001d4a9-\U0001d4ac'
   || '\U0001d4ae-\U0001d4b9\U0001d4bb\U0001d4bd-\U0001d4c3\U0001d4c5-\U0001d505'
   || '\U0001d507-\U0001d50a\U0001d50d-\U0001d514\U0001d516-\U0001d51c\U0001d51e-\U0001d539'
   || '\U0001d53b-\U0001d53e\U0001d540-\U0001d544\U0001d546\U0001d54a-\U0001d550'
   || '\U0001d552-\U0001d6a5\U0001d6a8-\U0001d7c9\U0001d7ce-\U0001d7ff]'
  )
$$;

-- -----------------------------------------------------------------------------
-- The same for a whole revision: what is asked, its passage, its answer and its solution.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "question_printable"(revision uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT content_printable(jsonb_build_array(
           r.body,
           (SELECT jsonb_agg(o.body) FROM question_options o WHERE o.revision_id = r.id),
           p.title, p.body, s.answer, s.solution))
    FROM question_revisions r
    LEFT JOIN question_passages p ON p.id = r.passage_id
    LEFT JOIN question_secrets s ON s.revision_id = r.id
   WHERE r.id = revision
$$;

-- -----------------------------------------------------------------------------
-- The database decides it for every search row, whichever code writes the row. What a
-- published revision consists of never changes, so the answer holds as long as the row.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "set_question_printable"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.printable := COALESCE(question_printable(NEW.revision_id), false);
  RETURN NEW;
END;
$$;
CREATE TRIGGER "question_search_printable" BEFORE INSERT OR UPDATE ON "question_search"
  FOR EACH ROW EXECUTE FUNCTION "set_question_printable"();

-- The questions published before.
UPDATE "question_search" SET "printable" = question_printable("revision_id")
 WHERE "printable" IS DISTINCT FROM question_printable("revision_id");

COMMIT;
