-- +goose Up
CREATE TABLE slb_auth.studio_admin_tokens (
    digest bytea PRIMARY KEY CHECK (octet_length(digest) = 32),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
REVOKE ALL ON slb_auth.studio_admin_tokens FROM PUBLIC;
