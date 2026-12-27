-- On a server for one client, only invited people may register. The login for sign-ins cannot read
-- invites, so it can only ask this one question.
create function is_invited(p_email text) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from invites
    where email = lower(p_email) and accepted_at is null and cancelled_at is null and expires_at > now()
  )
$$;--> statement-breakpoint
revoke execute on function is_invited(text) from public;--> statement-breakpoint
grant execute on function is_invited(text) to keel_auth;
