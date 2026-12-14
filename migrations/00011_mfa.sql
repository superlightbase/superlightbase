-- +goose Up
CREATE TABLE slb_auth.totp (
 user_id uuid PRIMARY KEY REFERENCES slb_auth.users ON DELETE CASCADE,
 secret bytea NOT NULL,
 pending_session uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 last_step bigint NOT NULL DEFAULT -1,
 attempts integer NOT NULL DEFAULT 0,
 window_start timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE slb_auth.mfa_challenges (
 digest bytea PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES slb_auth.totp ON DELETE CASCADE,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE INDEX mfa_challenge_expiry ON slb_auth.mfa_challenges(expires_at);
CREATE INDEX mfa_challenge_owner ON slb_auth.mfa_challenges(user_id);
CREATE TABLE slb_auth.recovery_codes (
 user_id uuid NOT NULL REFERENCES slb_auth.totp ON DELETE CASCADE,
 digest bytea NOT NULL,
 PRIMARY KEY(user_id,digest)
);
