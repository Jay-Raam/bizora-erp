grant update (credit_limit) on contacts to keel_app;--> statement-breakpoint

-- What a customer owes in all branches, less advances and notes that are not used yet. Somebody who
-- sees only one branch has to keep the limit of the whole organisation too.
create function customer_owes(p_contact uuid) returns bigint language sql stable security definer
set search_path = pg_catalog, public as $$
  select (
    coalesce((select sum(case when d.kind = 'invoice' then d.total - d.settled else d.settled - d.total end)
      from documents d where d.org_id = app_org_id() and d.contact_id = p_contact
        and d.status = 'open' and d.kind in ('invoice', 'creditNote')), 0)
    - coalesce((select sum(p.amount - p.used)
      from payments p where p.org_id = app_org_id() and p.contact_id = p_contact
        and p.status = 'posted' and p.kind = 'received'), 0)
  )::bigint
$$;--> statement-breakpoint
revoke execute on function customer_owes(uuid) from public;--> statement-breakpoint
grant execute on function customer_owes(uuid) to keel_app;
