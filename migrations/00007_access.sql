-- +goose Up
CREATE TABLE slb_auth.app_keys (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
 digest bytea UNIQUE NOT NULL CHECK (octet_length(digest)=32),
 configured boolean NOT NULL DEFAULT false,
 rpm integer NOT NULL DEFAULT 0 CHECK (rpm BETWEEN 0 AND 100000),
 window_start timestamptz,
 requests integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz
);
CREATE TABLE slb_auth.admin_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 created_at timestamptz NOT NULL DEFAULT now(),
 actor text NOT NULL,
 method text NOT NULL,
 route text NOT NULL,
 status integer NOT NULL
);
REVOKE ALL ON slb_auth.app_keys,slb_auth.admin_events FROM PUBLIC;
