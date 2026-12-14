-- Photon Exam Staff permission catalogue (Phase 3B). Additive only.
--
-- Registers the 17 approved permission keys with descriptions. It assigns none of
-- them: no role_permissions, user_permissions or invitation_permissions rows are
-- written, so every existing account, role, override and invitation keeps exactly the
-- access it had. The Owner already satisfies registered action grants through the
-- Owner policy. Staff receive these keys only through explicit Owner grants.
--
-- The whole change is one DO statement, so PostgreSQL applies it atomically: if the
-- definition check fails, none of the keys are inserted and the reason is reported.
DO $$
DECLARE
  catalogue constant jsonb := '{
    "taxonomy.manage": "Maintain academic categories, syllabi and topic pools.",
    "question.read": "Browse approved question prompts and safe previews. No answer keys or solutions.",
    "question.answers.read": "Restricted: view answer keys, solutions and original source material.",
    "question.write": "Create and edit draft questions.",
    "question.import": "Submit question files for import and follow their status.",
    "question.review": "Approve or reject draft questions, including their keys.",
    "question.publish": "Publish an approved question revision to the bank.",
    "blueprint.manage": "Manage exam patterns and blueprint versions.",
    "paper.read": "Browse saved papers and question-only previews.",
    "paper.generate": "Create, generate, edit, duplicate and freeze papers.",
    "expert.manage": "Endorse or withdraw Photon Expert papers.",
    "document.generate": "Generate and download question-only papers and classroom documents.",
    "document.answers": "Restricted: generate and download answer keys, solutions and other answer-bearing documents.",
    "exam.publish": "Schedule and publish official examination sittings.",
    "exam.archive": "Archive papers and closed sittings.",
    "result.read": "View scoped learner result summaries.",
    "result.release": "Release scores and solutions to learners."
  }';
  conflicting text;
BEGIN
  INSERT INTO permissions (id, key, description)
  SELECT gen_random_uuid(), c.key, c.value FROM jsonb_each_text(catalogue) AS c
  ON CONFLICT (key) DO NOTHING;

  -- A key that already existed must carry the same definition. Otherwise stop, so an
  -- unrelated permission is never silently reused under an approved name.
  SELECT string_agg(c.key, ', ' ORDER BY c.key) INTO conflicting
  FROM jsonb_each_text(catalogue) AS c
  LEFT JOIN permissions p ON p.key = c.key
  WHERE p.description IS DISTINCT FROM c.value;
  IF conflicting IS NOT NULL THEN
    RAISE EXCEPTION 'Existing permission definitions differ from the approved catalogue: %', conflicting;
  END IF;
END $$;
