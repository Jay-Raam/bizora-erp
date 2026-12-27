-- Passkeys belong to sign-in, like sessions. The app's business login never reads them.
alter table passkeys enable row level security;--> statement-breakpoint
grant select, insert, update, delete on passkeys to keel_auth;--> statement-breakpoint
create policy auth_passkeys on passkeys to keel_auth using (true) with check (true);
