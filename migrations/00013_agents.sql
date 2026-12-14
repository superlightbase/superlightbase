-- +goose Up
CREATE TABLE slb_auth.agents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
 digest bytea UNIQUE NOT NULL CHECK (octet_length(digest)=32),
 source text NOT NULL,
 relation_id oid NOT NULL,
 fields text[] NOT NULL,
 positions smallint[] NOT NULL,
 rpm integer NOT NULL CHECK (rpm BETWEEN 1 AND 600),
 requests integer NOT NULL DEFAULT 0,
 window_start timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz
);
CREATE TABLE slb_auth.agent_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 agent uuid NOT NULL REFERENCES slb_auth.agents(id),
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status integer NOT NULL
);
REVOKE ALL ON slb_auth.agents, slb_auth.agent_events FROM PUBLIC;

-- +goose Down
DROP TABLE slb_auth.agent_events, slb_auth.agents;
