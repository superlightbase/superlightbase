-- +goose Up
CREATE TABLE slb_auth.studio_owner (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    email text NOT NULL,
    salt bytea NOT NULL CHECK (octet_length(salt)=16),
    password_hash bytea NOT NULL CHECK (octet_length(password_hash)=32)
);
REVOKE ALL ON slb_auth.studio_owner FROM PUBLIC;
ALTER TABLE slb_auth.studio_admin_tokens ADD COLUMN browser boolean NOT NULL DEFAULT false;
