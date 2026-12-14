-- Personal notes for exercising REST and RPC with a user JWT.
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE slb_api.notes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL DEFAULT slb.uid() REFERENCES slb_auth.users(id) ON DELETE CASCADE,
    body text NOT NULL CHECK (length(trim(body)) > 0)
);
CREATE INDEX notes_owner ON slb_api.notes(owner_id);
ALTER TABLE slb_api.notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY personal_notes ON slb_api.notes TO slb_authenticated
    USING (owner_id = slb.uid()) WITH CHECK (owner_id = slb.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON slb_api.notes TO slb_authenticated;

CREATE FUNCTION slb_api.note_count(jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS 'SELECT jsonb_build_object(''count'',count(*)) FROM slb_api.notes';
REVOKE EXECUTE ON FUNCTION slb_api.note_count(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION slb_api.note_count(jsonb) TO slb_authenticated;
SELECT slb.enable_realtime('notes');
COMMIT;
