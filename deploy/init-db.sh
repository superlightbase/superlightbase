#!/bin/sh
set -eu
# The official entrypoint runs this only during creation of an empty cluster.
export SLB_OWNER_SECRET="$(cat /run/secrets/owner_password)"
psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
\getenv secret SLB_OWNER_SECRET
BEGIN;
CREATE ROLE slb_core LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB PASSWORD :'secret';
CREATE ROLE slb_api_user NOLOGIN;
CREATE ROLE slb_authenticated NOLOGIN;
GRANT slb_api_user, slb_authenticated TO slb_core;
ALTER DATABASE superlightbase OWNER TO slb_core;
REVOKE ALL ON DATABASE superlightbase FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO slb_core;
COMMIT;
SQL
unset SLB_OWNER_SECRET
