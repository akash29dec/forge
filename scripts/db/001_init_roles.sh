#!/bin/sh
set -eu

MIGRATOR_PWD="${FORGE_MIGRATOR_PASSWORD:-REPLACE_LOCALLY_MIGRATOR}"
APP_PWD="${FORGE_APP_PASSWORD:-REPLACE_LOCALLY_APP}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v db_name="$POSTGRES_DB" \
  -v migrator_pwd="$MIGRATOR_PWD" \
  -v app_pwd="$APP_PWD" <<'EOSQL'
SELECT format(
    'CREATE ROLE forge_migrator WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE',
    :'migrator_pwd'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'forge_migrator')
\gexec

SELECT format(
    'CREATE ROLE forge_app WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE',
    :'app_pwd'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'forge_app')
\gexec

ALTER SCHEMA public OWNER TO forge_migrator;
GRANT ALL ON SCHEMA public TO forge_migrator;

GRANT CONNECT ON DATABASE :"db_name" TO forge_app;
GRANT USAGE ON SCHEMA public TO forge_app;

-- Install required extensions as bootstrap superuser so forge_migrator stays NOSUPERUSER.
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forge_app;

ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO forge_app;
EOSQL
