-- Old password hashes belong to sign-in. The app's business login never reads them.
alter table password_history enable row level security;--> statement-breakpoint
grant select, insert, delete on password_history to keel_auth;--> statement-breakpoint
create policy auth_password_history on password_history to keel_auth using (true) with check (true);
