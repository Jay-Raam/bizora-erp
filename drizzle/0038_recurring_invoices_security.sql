-- Repeating invoices belong to a branch, like the invoices they copy.
alter table recurring_invoices enable row level security;--> statement-breakpoint
grant select, insert, update on recurring_invoices to keel_app;--> statement-breakpoint
create policy app_recurring_invoices on recurring_invoices to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint

-- The daily job has to know whose drafts are due, before it can act for anyone.
create function recurring_due(p_today date)
returns table (id uuid, branch_id uuid, created_by uuid, slug text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select r.id, r.branch_id, r.created_by, o.slug
  from recurring_invoices r join organisations o on o.id = r.org_id
  where r.active and r.next_on <= p_today and o.closed_at is null
  order by r.next_on limit 1000
$$;--> statement-breakpoint
revoke execute on function recurring_due(date) from public;--> statement-breakpoint
grant execute on function recurring_due(date) to keel_app;
