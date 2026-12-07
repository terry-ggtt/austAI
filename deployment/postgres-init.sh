#!/bin/sh
# Create the application database on a fresh PostgreSQL volume.
set -e
export AUST_DB_APP_PASSWORD="$(cat /run/secrets/db_password)"
if [ -z "$AUST_DB_APP_PASSWORD" ]; then
    echo 'AUST database password is required' >&2
    exit 1
fi
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv app_password AUST_DB_APP_PASSWORD
CREATE ROLE aust LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
CREATE DATABASE aust_ai OWNER aust;
REVOKE CONNECT ON DATABASE aust_ai FROM PUBLIC;
SQL
unset AUST_DB_APP_PASSWORD
