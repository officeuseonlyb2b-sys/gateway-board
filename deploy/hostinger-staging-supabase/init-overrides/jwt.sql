-- Staging-only counterpart of Supabase's self-hosted jwt.sql template.
-- Values are obtained when psql runs from container environment variables;
-- no JWT or password value is stored in this repository.
\set jwt_secret `echo "$JWT_SECRET"`
\set jwt_exp `echo "$JWT_EXP"`
\set db_name `echo "${POSTGRES_DB:-postgres}"`

ALTER DATABASE :db_name SET "app.settings.jwt_secret" TO :'jwt_secret';
ALTER DATABASE :db_name SET "app.settings.jwt_exp" TO :'jwt_exp';
