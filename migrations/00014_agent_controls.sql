-- +goose Up
CREATE TABLE slb_auth.agent_scopes (
 agent uuid NOT NULL REFERENCES slb_auth.agents(id) ON DELETE CASCADE,
 source text NOT NULL,
 relation_id oid NOT NULL,
 fields text[] NOT NULL,
 positions smallint[] NOT NULL,
 PRIMARY KEY(agent, source)
);
INSERT INTO slb_auth.agent_scopes SELECT id,source,relation_id,fields,positions FROM slb_auth.agents;
ALTER TABLE slb_auth.agents DROP COLUMN source, DROP COLUMN relation_id,
 DROP COLUMN fields, DROP COLUMN positions, ADD COLUMN expires_at timestamptz,
 ADD COLUMN generation integer NOT NULL DEFAULT 1;
CREATE TABLE slb_auth.agent_retention (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 days integer NOT NULL CHECK (days BETWEEN 0 AND 3650)
);
INSERT INTO slb_auth.agent_retention(days) VALUES(0);
REVOKE ALL ON slb_auth.agent_retention,slb_auth.agent_scopes FROM PUBLIC;
CREATE INDEX agent_events_time ON slb_auth.agent_events(at);

-- +goose Down
-- Earlier versions cannot enforce multi-table grants or expiration.
ALTER TABLE slb_auth.agents ADD COLUMN source text, ADD COLUMN relation_id oid,
 ADD COLUMN fields text[], ADD COLUMN positions smallint[];
UPDATE slb_auth.agents a SET source=s.source,relation_id=s.relation_id,
 fields=s.fields,positions=s.positions,
 revoked_at=CASE WHEN a.expires_at IS NOT NULL OR s.n>1 THEN coalesce(a.revoked_at,now()) ELSE a.revoked_at END
 FROM (SELECT DISTINCT ON(agent) *,count(*) OVER(PARTITION BY agent) n
 FROM slb_auth.agent_scopes ORDER BY agent,source) s WHERE a.id=s.agent;
ALTER TABLE slb_auth.agents ALTER COLUMN source SET NOT NULL, ALTER COLUMN relation_id SET NOT NULL,
 ALTER COLUMN fields SET NOT NULL, ALTER COLUMN positions SET NOT NULL,
 DROP COLUMN expires_at,DROP COLUMN generation;
DROP TABLE slb_auth.agent_retention,slb_auth.agent_scopes;
DROP INDEX slb_auth.agent_events_time;
