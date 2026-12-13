-- +goose Up
CREATE SCHEMA slb_auth;
REVOKE ALL ON SCHEMA slb_auth FROM PUBLIC;

CREATE TABLE slb_auth.signing_key (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    secret bytea NOT NULL CHECK (octet_length(secret) = 32)
);

CREATE TABLE slb_auth.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE,
    salt bytea NOT NULL,
    argon2id_v1 bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE slb_auth.sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES slb_auth.users ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days'
);
CREATE INDEX sessions_owner ON slb_auth.sessions(user_id);
CREATE INDEX sessions_expiry ON slb_auth.sessions(expires_at);
CREATE TABLE slb_auth.refresh_tokens (
    digest bytea PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES slb_auth.sessions ON DELETE CASCADE,
    used boolean NOT NULL DEFAULT false
);
CREATE INDEX tokens_session ON slb_auth.refresh_tokens(session_id);
CREATE UNIQUE INDEX active_refresh ON slb_auth.refresh_tokens(session_id) WHERE NOT used;

CREATE FUNCTION slb.uid() RETURNS uuid LANGUAGE sql STABLE AS
    'SELECT nullif(current_setting(''slb.user_id'', true), '''')::uuid';
REVOKE EXECUTE ON FUNCTION slb.uid() FROM PUBLIC;
