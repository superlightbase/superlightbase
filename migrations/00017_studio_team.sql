-- +goose Up
ALTER TABLE slb_auth.studio_owner RENAME TO studio_admins;
ALTER TABLE slb_auth.studio_admins
    DROP COLUMN singleton,
    ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ADD COLUMN role text NOT NULL DEFAULT 'owner' CHECK(role IN ('owner','admin','developer','viewer')),
    ADD COLUMN display_name text NOT NULL DEFAULT '',
    ADD COLUMN avatar text NOT NULL DEFAULT '',
    ADD COLUMN factor bytea,
    ADD COLUMN last_step bigint NOT NULL DEFAULT -1,
    ADD COLUMN recovery text[] NOT NULL DEFAULT '{}',
    ADD UNIQUE(email);
CREATE UNIQUE INDEX studio_one_owner ON slb_auth.studio_admins(role) WHERE role='owner';

-- Old cookies predate identity binding. Require a fresh login.
DELETE FROM slb_auth.studio_admin_tokens WHERE browser;
ALTER TABLE slb_auth.studio_admin_tokens
    ADD COLUMN admin_id uuid REFERENCES slb_auth.studio_admins(id) ON DELETE CASCADE,
    ADD COLUMN session_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    ADD COLUMN issued_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN device text NOT NULL DEFAULT '',
    ADD COLUMN pending_factor bytea,
    ADD COLUMN pending_until timestamptz,
    ADD CONSTRAINT studio_session_identity CHECK (browser = (admin_id IS NOT NULL));
CREATE INDEX studio_admin_sessions ON slb_auth.studio_admin_tokens(admin_id);
