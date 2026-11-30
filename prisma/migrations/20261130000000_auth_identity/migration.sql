BEGIN;

ALTER TABLE users
  ADD COLUMN passkey_recovery_hash char(64),
  ADD COLUMN city varchar(100),
  ADD COLUMN target_exam varchar(32),
  ADD COLUMN target_year integer,
  ADD COLUMN terms_version varchar(64),
  ADD COLUMN terms_accepted_at timestamptz(6),
  ADD COLUMN permission_revision integer NOT NULL DEFAULT 0;

-- No old browser credential is accepted under the new session contract.
UPDATE user_sessions SET revoked_at = COALESCE(revoked_at, now());
ALTER TABLE user_sessions RENAME COLUMN session_id TO token_hash;
ALTER TABLE user_sessions ALTER COLUMN token_hash TYPE char(64)
  USING encode(sha256(convert_to(token_hash, 'UTF8')), 'hex');
ALTER INDEX user_sessions_session_id_key RENAME TO user_sessions_token_hash_key;
ALTER TABLE user_sessions
  ADD COLUMN administrative boolean NOT NULL DEFAULT false,
  ADD COLUMN authenticated_at timestamptz(6) NOT NULL DEFAULT now();

CREATE TABLE invitation_permissions (
  invitation_id uuid NOT NULL REFERENCES admin_invitations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  permission_id uuid NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  PRIMARY KEY (invitation_id, permission_id)
);
CREATE TABLE admin_passkeys (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  credential_id text NOT NULL, public_key bytea NOT NULL, counter bigint NOT NULL
);
CREATE UNIQUE INDEX admin_passkeys_credential_id_key ON admin_passkeys(credential_id);
CREATE TABLE admin_passkey_challenges (
  ticket_hash char(64) PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  challenge text NOT NULL,enrollment boolean NOT NULL,expires_at timestamptz(6) NOT NULL
);
CREATE INDEX admin_passkey_challenges_user_id_idx ON admin_passkey_challenges(user_id);
CREATE INDEX admin_passkey_challenges_expires_at_idx ON admin_passkey_challenges(expires_at);

CREATE TABLE auth_rate_buckets (
  key char(64) PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz(6) NOT NULL
);
CREATE INDEX auth_rate_buckets_expires_at_idx ON auth_rate_buckets(expires_at);
CREATE TABLE oidc_transactions (
  state_hash char(64) PRIMARY KEY,
  browser_hash char(64) NOT NULL,
  verifier varchar(128) NOT NULL,
  nonce varchar(128) NOT NULL,
  intent varchar(16) NOT NULL,
  terms_version varchar(64),
  link_session_id uuid,
  expires_at timestamptz(6) NOT NULL
);
CREATE INDEX oidc_transactions_expires_at_idx ON oidc_transactions(expires_at);

INSERT INTO roles (id, key, name, is_system)
VALUES (gen_random_uuid(), 'OWNER', 'Owner', true),
       (gen_random_uuid(), 'STAFF', 'Staff Admin', true),
       (gen_random_uuid(), 'LEARNER', 'Learner', true)
ON CONFLICT (key) DO NOTHING;
INSERT INTO permissions (id, key)
SELECT gen_random_uuid(), p FROM unnest(ARRAY[
  'courses','tests','learners','subscriptions','pricing','books.edit','books.photos',
  'inventory.adjust','pricing.change','payments.verify','orders.process','dispatch.manage',
  'cancellations.decide','returns.review','refunds.record','reports.view'
]) AS p ON CONFLICT (key) DO NOTHING;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studyverse_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON auth_events FROM studyverse_app;
  END IF;
END $$;
COMMIT;
