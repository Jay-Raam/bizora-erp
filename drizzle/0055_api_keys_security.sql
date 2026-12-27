alter table api_keys enable row level security;--> statement-breakpoint
grant select, insert on api_keys to keel_app;--> statement-breakpoint
grant update (revoked_at, last_used_at) on api_keys to keel_app;--> statement-breakpoint
create policy app_api_keys on api_keys to keel_app
  using (org_id = (select app_org_id())) with check (org_id = (select app_org_id()));--> statement-breakpoint

-- The organisation is not known until the key is found. It answers only for the whole key.
create function use_api_key(p_hash bytea)
returns table (id uuid, user_id uuid, slug text)
language sql volatile security definer set search_path = pg_catalog, public as $$
  update api_keys k set last_used_at = now()
  from organisations o
  where k.token_hash = p_hash and k.revoked_at is null and o.id = k.org_id
  returning k.id, k.created_by, o.slug
$$;--> statement-breakpoint
revoke execute on function use_api_key(bytea) from public;--> statement-breakpoint
grant execute on function use_api_key(bytea) to keel_app;--> statement-breakpoint

-- Whoever could give roles can make keys, because a key never does more than its maker.
insert into role_permissions (org_id, role_id, permission)
  select p.org_id, p.role_id, n.name from role_permissions p
  cross join (values ('apiKey.view'), ('apiKey.add'), ('apiKey.delete')) as n(name)
  where p.permission = 'role.edit'
on conflict do nothing;
