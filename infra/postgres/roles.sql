-- Three logins, so that a mistake in one place cannot reach everything.
--   keel_owner  owns the tables. Only used while a new version changes the database.
--   keel_app    business data, always behind row-level security.
--   keel_auth   people, sessions and codes.
-- infra/install.sh runs this once, with generated passwords.

create role keel_owner login password :'owner_password' connection limit 5;
create role keel_app login password :'app_password' connection limit 60;
create role keel_auth login password :'auth_password' connection limit 60;

create database keel owner keel_owner encoding 'UTF8' locale 'C.UTF-8' template template0;
revoke all on database keel from public;
grant connect on database keel to keel_app, keel_auth;

-- The app sets these for itself too. This also stops a forgotten query of a person with psql.
alter role keel_app set statement_timeout = '30s';
alter role keel_app set idle_in_transaction_session_timeout = '30s';
alter role keel_auth set statement_timeout = '30s';
alter role keel_auth set idle_in_transaction_session_timeout = '30s';
