-- +goose Up
CREATE TABLE slb_auth.oauth_providers (
 name text PRIMARY KEY CHECK (name IN ('google','github')),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO slb_auth.oauth_providers(name) VALUES ('google'),('github');

ALTER TABLE slb_auth.users ADD COLUMN has_password boolean NOT NULL DEFAULT true;
CREATE TABLE slb_auth.identities (
 provider text NOT NULL REFERENCES slb_auth.oauth_providers(name),
 subject text NOT NULL,
 user_id uuid NOT NULL REFERENCES slb_auth.users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(provider,subject),
 UNIQUE(user_id,provider)
);

CREATE TABLE slb_auth.oauth_requests (
 digest bytea PRIMARY KEY,
 provider text NOT NULL REFERENCES slb_auth.oauth_providers(name),
 challenge text NOT NULL,
 session_id uuid REFERENCES slb_auth.sessions(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
CREATE INDEX oauth_request_expiry ON slb_auth.oauth_requests(expires_at);
