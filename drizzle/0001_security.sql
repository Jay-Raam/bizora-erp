-- Who may do what, enforced by PostgreSQL itself.
--
--   keel_owner  owns the tables and runs migrations. Never used by the running app.
--   keel_app    business data. Sees only the organisation and branches set for the transaction.
--   keel_auth   sign-in only: people, sessions, codes. Cannot read business data.
--
-- The app sets app.user_id, app.org_id and app.branch_ids at the start of every transaction.
-- With nothing set, every policy below is false and no rows are visible.

revoke all on schema public from public;--> statement-breakpoint
grant usage on schema public to keel_app, keel_auth;--> statement-breakpoint
alter default privileges revoke execute on functions from public;--> statement-breakpoint

create function app_user_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;--> statement-breakpoint
create function app_org_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;--> statement-breakpoint
-- 'all' means every branch of the organisation.
create function app_all_branches() returns boolean language sql stable
  as $$ select coalesce(current_setting('app.branch_ids', true), '') = 'all' $$;--> statement-breakpoint
create function app_branch_ids() returns uuid[] language sql stable
  as $$ select case when current_setting('app.branch_ids', true) in ('', 'all') then '{}'::uuid[]
                    else string_to_array(current_setting('app.branch_ids', true), ',')::uuid[] end $$;--> statement-breakpoint
grant execute on function app_user_id(), app_org_id(), app_all_branches(), app_branch_ids() to keel_app;--> statement-breakpoint

alter table users enable row level security;--> statement-breakpoint
alter table recovery_codes enable row level security;--> statement-breakpoint
alter table sessions enable row level security;--> statement-breakpoint
alter table security_events enable row level security;--> statement-breakpoint
alter table organisations enable row level security;--> statement-breakpoint
alter table branches enable row level security;--> statement-breakpoint
alter table memberships enable row level security;--> statement-breakpoint
alter table roles enable row level security;--> statement-breakpoint
alter table role_permissions enable row level security;--> statement-breakpoint
alter table role_assignments enable row level security;--> statement-breakpoint
alter table invites enable row level security;--> statement-breakpoint
alter table audit_log enable row level security;--> statement-breakpoint
alter table email_outbox enable row level security;--> statement-breakpoint

-- Sign-in ---------------------------------------------------------------

grant select, insert, update on users, sessions to keel_auth;--> statement-breakpoint
grant select, insert, update, delete on recovery_codes to keel_auth;--> statement-breakpoint
grant select, insert on security_events to keel_auth;--> statement-breakpoint
grant select, insert, update, delete on email_outbox to keel_auth;--> statement-breakpoint
create policy auth_users on users to keel_auth using (true) with check (true);--> statement-breakpoint
create policy auth_sessions on sessions to keel_auth using (true) with check (true);--> statement-breakpoint
create policy auth_recovery_codes on recovery_codes to keel_auth using (true) with check (true);--> statement-breakpoint
create policy auth_security_events on security_events to keel_auth using (true) with check (true);--> statement-breakpoint
create policy auth_email_outbox on email_outbox to keel_auth using (true) with check (true);--> statement-breakpoint

-- Business data ---------------------------------------------------------
-- Before an organisation is chosen, a person sees only their own memberships and roles.
-- After it is chosen, they see only that organisation.

-- Column grant: business code can never read password hashes or MFA secrets.
grant select (id, email, name) on users to keel_app;--> statement-breakpoint
create policy app_users on users for select to keel_app using (
  id = app_user_id()
  or exists (select 1 from memberships m where m.user_id = users.id and m.org_id = app_org_id())
);--> statement-breakpoint

grant select, delete on memberships to keel_app;--> statement-breakpoint
create policy app_memberships on memberships to keel_app using (
  org_id = app_org_id() or (app_org_id() is null and user_id = app_user_id())
);--> statement-breakpoint

grant select on organisations to keel_app;--> statement-breakpoint
grant update (name, trade, mfa_policy) on organisations to keel_app;--> statement-breakpoint
create policy app_organisations on organisations to keel_app using (
  id = app_org_id()
  or (app_org_id() is null and exists (
    select 1 from memberships m where m.org_id = organisations.id and m.user_id = app_user_id()))
);--> statement-breakpoint

grant select, delete on role_assignments to keel_app;--> statement-breakpoint
grant insert on role_assignments to keel_app;--> statement-breakpoint
create policy app_role_assignments on role_assignments to keel_app using (
  (org_id = app_org_id() and (app_all_branches() or branch_id is null or branch_id = any(app_branch_ids())))
  or (app_org_id() is null and user_id = app_user_id())
) with check (
  org_id = app_org_id() and (app_all_branches() or branch_id = any(app_branch_ids()))
);--> statement-breakpoint

grant select, insert, delete on roles to keel_app;--> statement-breakpoint
grant update (name, description, requires_mfa) on roles to keel_app;--> statement-breakpoint
create policy app_roles on roles to keel_app using (
  org_id = app_org_id()
  or (app_org_id() is null and exists (
    select 1 from role_assignments a where a.role_id = roles.id and a.user_id = app_user_id()))
) with check (org_id = app_org_id());--> statement-breakpoint

grant select, insert, delete on role_permissions to keel_app;--> statement-breakpoint
create policy app_role_permissions on role_permissions to keel_app using (
  org_id = app_org_id()
  or (app_org_id() is null and exists (
    select 1 from role_assignments a where a.role_id = role_permissions.role_id and a.user_id = app_user_id()))
) with check (org_id = app_org_id());--> statement-breakpoint

grant select, insert on branches to keel_app;--> statement-breakpoint
grant update (name, state_code, gstin, closed_at) on branches to keel_app;--> statement-breakpoint
create policy app_branches on branches to keel_app using (
  (org_id = app_org_id() and (app_all_branches() or id = any(app_branch_ids())))
  or (app_org_id() is null and (
    exists (select 1 from memberships m where m.org_id = branches.org_id and m.user_id = app_user_id() and m.is_owner)
    or exists (select 1 from role_assignments a where a.org_id = branches.org_id and a.user_id = app_user_id()
               and (a.branch_id is null or a.branch_id = branches.id))))
) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

grant select on invites to keel_app;--> statement-breakpoint
grant insert on invites to keel_app;--> statement-breakpoint
grant update (cancelled_at) on invites to keel_app;--> statement-breakpoint
create policy app_invites on invites to keel_app using (
  org_id = app_org_id() and (app_all_branches() or branch_id = any(app_branch_ids()))
) with check (
  -- Only accept_invite() can mark an invite as accepted.
  org_id = app_org_id() and (app_all_branches() or branch_id = any(app_branch_ids())) and accepted_at is null
);--> statement-breakpoint

-- Business code may queue an email but never read one back.
grant insert on email_outbox to keel_app;--> statement-breakpoint
create policy app_email_outbox on email_outbox for insert to keel_app with check (app_user_id() is not null);--> statement-breakpoint

-- History ---------------------------------------------------------------
-- No update or delete is granted to anyone, so history can only grow.

grant select on audit_log to keel_app;--> statement-breakpoint
grant insert on audit_log to keel_app;--> statement-breakpoint
create policy app_audit_read on audit_log for select to keel_app using (
  org_id = app_org_id() and (app_all_branches() or branch_id = any(app_branch_ids()))
);--> statement-breakpoint
create policy app_audit_add on audit_log for insert to keel_app with check (org_id = app_org_id());--> statement-breakpoint

create function audit_log_hash(entry audit_log) returns bytea language sql immutable as $$
  select sha256(entry.previous_hash || convert_to(jsonb_build_array(
    entry.org_id, entry.seq, extract(epoch from entry.at)::text, entry.branch_id, entry.actor_id,
    entry.actor_name, entry.actor_role, entry.action, entry.entity_type, entry.entity_id,
    entry.entity_label, entry.changes, entry.ip, entry.user_agent)::text, 'UTF8'))
$$;--> statement-breakpoint

-- Numbers each entry and links it to the one before. The time and the person come from the
-- database session, so application code cannot fake them.
create function audit_log_link() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare last_entry record;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.org_id::text, 1));
  select seq, hash into last_entry from audit_log where org_id = new.org_id order by seq desc limit 1;
  new.at := clock_timestamp();
  new.actor_id := app_user_id();
  new.seq := coalesce(last_entry.seq, 0) + 1;
  new.previous_hash := coalesce(last_entry.hash, ''::bytea);
  new.hash := audit_log_hash(new);
  return new;
end $$;--> statement-breakpoint
create trigger audit_log_link before insert on audit_log
  for each row execute function audit_log_link();--> statement-breakpoint

-- Stops everyone, including the table owner, unless the trigger itself is removed.
create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% can only be added to', tg_table_name using errcode = 'insufficient_privilege';
end $$;--> statement-breakpoint
create trigger audit_log_add_only before update or delete or truncate on audit_log
  for each statement execute function refuse_change();--> statement-breakpoint

-- Returns the number of the first damaged entry, or null when the whole history is intact.
create function audit_log_first_problem() returns bigint language plpgsql stable security definer
set search_path = pg_catalog, public as $$
declare entry audit_log; expected_seq bigint := 0; expected_hash bytea := ''::bytea;
begin
  if not app_all_branches() then raise exception 'Needs access to all branches' using errcode = 'insufficient_privilege'; end if;
  for entry in select * from audit_log where org_id = app_org_id() order by seq loop
    expected_seq := expected_seq + 1;
    if entry.seq <> expected_seq or entry.previous_hash <> expected_hash or entry.hash <> audit_log_hash(entry) then
      return expected_seq;
    end if;
    expected_hash := entry.hash;
  end loop;
  return null;
end $$;--> statement-breakpoint
grant execute on function audit_log_first_problem() to keel_app;--> statement-breakpoint

-- Joining an organisation ----------------------------------------------
-- The app has no right to insert memberships. These functions are the only two ways in.

create function create_organisation(
  p_name text, p_trade text, p_slug text,
  p_branch_name text, p_branch_code text, p_branch_slug text, p_state_code text, p_gstin text
) returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare new_id uuid; free_slug text := p_slug;
begin
  if app_user_id() is null then raise exception 'Not signed in' using errcode = 'insufficient_privilege'; end if;
  perform pg_advisory_xact_lock(hashtextextended(app_user_id()::text, 2));
  if (select count(*) from organisations where created_by = app_user_id()) >= 20 then
    raise exception 'Too many organisations' using errcode = 'KL001';
  end if;
  while exists (select 1 from organisations where slug = free_slug) loop
    free_slug := p_slug || '-' || substr(md5(random()::text), 1, 4);
  end loop;
  insert into organisations (slug, name, trade, created_by)
    values (free_slug, p_name, p_trade, app_user_id()) returning id into new_id;
  insert into branches (org_id, slug, name, code, head_office, state_code, gstin)
    values (new_id, p_branch_slug, p_branch_name, p_branch_code, true, p_state_code, p_gstin);
  insert into memberships (org_id, user_id, is_owner) values (new_id, app_user_id(), true);
  return new_id;
end $$;--> statement-breakpoint
grant execute on function create_organisation(text, text, text, text, text, text, text, text) to keel_app;--> statement-breakpoint

-- Invites are matched to the person's verified email address, so no secret link is needed.
create function my_invites() returns table (
  id uuid, organisation text, role text, branch text, invited_by text, expires_at timestamptz
) language sql stable security definer set search_path = pg_catalog, public as $$
  select i.id, o.name, r.name, b.name, u.name, i.expires_at
  from users me
  join invites i on i.email = me.email
  join organisations o on o.id = i.org_id
  join roles r on r.id = i.role_id
  left join branches b on b.id = i.branch_id
  join users u on u.id = i.invited_by
  where me.id = app_user_id() and i.accepted_at is null and i.cancelled_at is null and i.expires_at > now()
  order by i.id
$$;--> statement-breakpoint
grant execute on function my_invites() to keel_app;--> statement-breakpoint

create function accept_invite(p_invite uuid) returns uuid language plpgsql security definer
set search_path = pg_catalog, public as $$
declare invite invites;
begin
  update invites i set accepted_at = now() from users me
    where i.id = p_invite and me.id = app_user_id() and i.email = me.email
      and i.accepted_at is null and i.cancelled_at is null and i.expires_at > now()
    returning i.* into invite;
  if invite.id is null then return null; end if;
  insert into memberships (org_id, user_id) values (invite.org_id, app_user_id()) on conflict do nothing;
  insert into role_assignments (org_id, user_id, role_id, branch_id)
    values (invite.org_id, app_user_id(), invite.role_id, invite.branch_id) on conflict do nothing;
  return invite.org_id;
end $$;--> statement-breakpoint
grant execute on function accept_invite(uuid) to keel_app;
