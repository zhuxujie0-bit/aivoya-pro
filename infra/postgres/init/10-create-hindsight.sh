#!/bin/bash
set -Eeuo pipefail

: "${HINDSIGHT_DB_PASSWORD:?HINDSIGHT_DB_PASSWORD must be supplied}"

psql=(psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --no-password)

"${psql[@]}" --set="hindsight_password=$HINDSIGHT_DB_PASSWORD" <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hindsight') THEN
    CREATE ROLE hindsight LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  ALTER ROLE hindsight LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
END
$$;
ALTER ROLE hindsight PASSWORD :'hindsight_password';
SQL

hindsight_database_exists="$(${psql[@]} --tuples-only --no-align --command="SELECT 1 FROM pg_database WHERE datname = 'hindsight'")"
if [[ "$hindsight_database_exists" != "1" ]]; then
  "${psql[@]}" --command='CREATE DATABASE hindsight OWNER hindsight'
fi

psql_hindsight=(psql --username "$POSTGRES_USER" --dbname hindsight --no-password)
"${psql_hindsight[@]}" --command='CREATE EXTENSION IF NOT EXISTS vector'
"${psql_hindsight[@]}" --command='ALTER DATABASE hindsight OWNER TO hindsight'
"${psql_hindsight[@]}" --command='GRANT CONNECT ON DATABASE hindsight TO hindsight'
"${psql_hindsight[@]}" --command='GRANT USAGE, CREATE ON SCHEMA public TO hindsight'
