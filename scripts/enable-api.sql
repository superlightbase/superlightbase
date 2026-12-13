-- Run via psql as the database administrator after Core has run migrations.
\set ON_ERROR_STOP on
BEGIN;
SELECT 'CREATE ROLE slb_authenticated NOLOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='slb_authenticated') \gexec
SELECT 'CREATE ROLE slb_api_user NOLOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='slb_api_user') \gexec
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('slb_api_user','slb_authenticated')
        AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole OR rolcreatedb OR rolreplication
        OR EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid))) THEN
        RAISE EXCEPTION 'API roles must be restricted NOLOGIN roles without inherited roles';
    END IF;
END $$;
GRANT USAGE ON SCHEMA slb_api TO slb_api_user;
GRANT slb_api_user TO CURRENT_USER;
GRANT USAGE ON SCHEMA slb_api,slb TO slb_authenticated;
GRANT EXECUTE ON FUNCTION slb.uid() TO slb_authenticated;
GRANT slb_authenticated TO CURRENT_USER;
COMMIT;
