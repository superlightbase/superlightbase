-- Run via psql as the database administrator after Core has run migrations.
\set ON_ERROR_STOP on
BEGIN;
SELECT 'CREATE ROLE slb_api_user NOLOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='slb_api_user') \gexec
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='slb_api_user'
        AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole OR rolcreatedb)) THEN
        RAISE EXCEPTION 'slb_api_user must be a restricted NOLOGIN role';
    END IF;
END $$;
GRANT USAGE ON SCHEMA slb_api TO slb_api_user;
GRANT slb_api_user TO CURRENT_USER;
COMMIT;
