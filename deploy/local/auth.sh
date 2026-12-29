#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv password AUTH_DB_PASSWORD
CREATE ROLE auth_owner LOGIN PASSWORD :'password';
CREATE SCHEMA auth AUTHORIZATION auth_owner;
ALTER ROLE auth_owner SET search_path = auth, public;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
SQL
