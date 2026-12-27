alter table organisation_requests enable row level security;--> statement-breakpoint

-- The sign-in login takes new requests and reads them for the person who sent them.
grant select, insert on organisation_requests to keel_auth;--> statement-breakpoint
create policy auth_organisation_requests on organisation_requests to keel_auth
  using (true) with check (true);--> statement-breakpoint

-- The business login sees them only for the platform admin, whom the app has checked before
-- it says so to the database.
create function app_platform_admin() returns boolean language sql stable
  as $$ select coalesce(current_setting('app.platform_admin', true), '') = 'on' $$;--> statement-breakpoint
grant execute on function app_platform_admin() to keel_app;--> statement-breakpoint
grant select on organisation_requests to keel_app;--> statement-breakpoint
grant update (status, reason, decided_by, decided_at, org_id) on organisation_requests to keel_app;--> statement-breakpoint
create policy app_organisation_requests on organisation_requests to keel_app
  using (app_platform_admin()) with check (app_platform_admin());--> statement-breakpoint

-- Sign-in is refused while somebody has nothing but a waiting request. The sign-in login cannot
-- read memberships or invites, so it can only ask this one question.
create function is_waiting_for_approval(p_user uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from organisation_requests where user_id = p_user and status = 'pending')
    and not exists (select 1 from memberships where user_id = p_user)
    and not exists (
      select 1 from invites i join users u on u.email = i.email
      where u.id = p_user and i.accepted_at is null and i.cancelled_at is null and i.expires_at > now())
$$;--> statement-breakpoint
revoke execute on function is_waiting_for_approval(uuid) from public;--> statement-breakpoint
grant execute on function is_waiting_for_approval(uuid) to keel_auth;--> statement-breakpoint

-- Tells the admin that a GSTIN is in use, without showing whose it is.
create function is_gstin_in_use(p_gstin text) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_gstin <> '' and app_platform_admin()
    and exists (select 1 from branches where gstin = p_gstin)
$$;--> statement-breakpoint
revoke execute on function is_gstin_in_use(text) from public;--> statement-breakpoint
grant execute on function is_gstin_in_use(text) to keel_app;
