-- +goose Up
-- A transaction can coalesce repeated changes to the same table. No row data
-- or credentials belong in a PostgreSQL notification.
-- +goose StatementBegin
CREATE FUNCTION slb.realtime_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM pg_notify('slb_realtime_v1', TG_TABLE_NAME);
    RETURN NULL;
END;
$$;
-- +goose StatementEnd
REVOKE ALL ON FUNCTION slb.realtime_changed() FROM PUBLIC;

-- +goose StatementBegin
CREATE FUNCTION slb.enable_realtime(table_name text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    relation_oid oid;
BEGIN
    SELECT c.oid INTO relation_oid FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='slb_api' AND c.relname=table_name
      AND c.relkind IN ('r','p') AND NOT c.relispartition
      AND c.relname ~ '^[a-z_][a-z0-9_]{0,62}$'
      AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p');
    IF relation_oid IS NULL THEN
        RAISE EXCEPTION 'Expected a primary-key table in slb_api';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=relation_oid AND tgname='slb_realtime_v1') THEN
        EXECUTE format('CREATE TRIGGER slb_realtime_v1 AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON slb_api.%I FOR EACH STATEMENT EXECUTE FUNCTION slb.realtime_changed()',table_name);
    END IF;
END;
$$;
-- +goose StatementEnd
REVOKE ALL ON FUNCTION slb.enable_realtime(text) FROM PUBLIC;

-- +goose StatementBegin
DO $$
DECLARE
    item record;
BEGIN
    FOR item IN
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='slb_api' AND c.relkind IN ('r','p') AND NOT c.relispartition
          AND c.relname ~ '^[a-z_][a-z0-9_]{0,62}$'
          AND has_table_privilege(c.oid,'TRIGGER')
          AND EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p')
          AND EXISTS (SELECT FROM aclexplode(c.relacl) a WHERE a.privilege_type='SELECT'
                      AND a.grantee IN (to_regrole('slb_api_user'),to_regrole('slb_authenticated')))
        ORDER BY c.oid
    LOOP
        PERFORM slb.enable_realtime(item.relname);
    END LOOP;
END;
$$;
-- +goose StatementEnd
