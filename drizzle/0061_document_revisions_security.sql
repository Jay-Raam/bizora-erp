-- An issued order or bill can be changed, by a new revision of it in one transaction and in no
-- other way. Everything that names it to the other side stays as it was.
create or replace function document_issued() returns trigger language plpgsql as $$
declare this_transaction text := pg_current_xact_id()::text;
begin
  if old.kind in ('purchaseOrder', 'bill')
    and (old.status = 'open' or (old.kind = 'purchaseOrder' and old.status = 'closed'))
    and (new.revision = old.revision + 1
      or (new.revision = old.revision and old.revised_in = this_transaction))
  then
    if (new.id, new.org_id, new.kind, new.branch_id, new.contact_id, new.number, new.self_number,
        new.status, new.settled, new.source_id, new.tax_period, new.created_by)
      is distinct from
      (old.id, old.org_id, old.kind, old.branch_id, old.contact_id, old.number, old.self_number,
        old.status, old.settled, old.source_id, old.tax_period, old.created_by)
      or (old.kind = 'bill' and new.date <> old.date)
    then
      raise exception 'This part of an issued document cannot be changed' using errcode = 'KL005';
    end if;
    new.revised_in := this_transaction;
    return new;
  end if;
  if old.kind = 'goodsReceipt' and old.status = 'closed' and new.status = 'open'
    and to_jsonb(new) - 'status' = to_jsonb(old) - 'status' then
    return new;
  end if;
  -- A change that was asked for can be dropped even after the order was closed.
  if old.status in ('closed', 'cancelled', 'discarded')
    and to_jsonb(new) - 'pending_change' <> to_jsonb(old) - 'pending_change' then
    raise exception 'A finished document cannot be changed' using errcode = 'KL005';
  end if;
  if old.status = 'open' and (
    to_jsonb(new) - '{settled,status,pending_change,version}'::text[]
      <> to_jsonb(old) - '{settled,status,pending_change,version}'::text[]
    or new.status not in ('open', 'closed', 'cancelled')
  ) then
    raise exception 'An issued document cannot be changed' using errcode = 'KL005';
  end if;
  return new;
end $$;--> statement-breakpoint

create or replace function document_line_issued() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare current_status text; revised text;
begin
  select status, revised_in into current_status, revised
    from documents where id = coalesce(new.document_id, old.document_id);
  if current_status not in ('draft', 'approval')
    and revised is distinct from pg_current_xact_id()::text then
    raise exception 'The lines of an issued document cannot be changed' using errcode = 'KL005';
  end if;
  return coalesce(new, old);
end $$;--> statement-breakpoint

-- New figures of a bill cannot slip into a month that is being filed.
create or replace function document_gst_month() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if (old.status in ('draft', 'approval') and new.status = 'open')
    or (old.status = 'open' and new.status = 'cancelled')
    or (new.kind = 'bill' and (new.taxable, new.cgst, new.sgst, new.igst, new.total)
      is distinct from (old.taxable, old.cgst, old.sgst, old.igst, old.total) and old.status = 'open')
  then
    if new.kind in ('invoice', 'creditNote') then
      perform check_gst_month(new.org_id, new.seller ->> 'gstin', 'GSTR-1', new.tax_period);
    elsif new.kind in ('bill', 'debitNote') then
      perform check_gst_month(new.org_id, new.buyer ->> 'gstin', 'GSTR-3B', new.tax_period);
    end if;
  end if;
  return new;
end $$;--> statement-breakpoint

-- The figures of a version that was edited away are left out, with their reversals.
create or replace function traded_items(p_side text, p_from date, p_to date)
returns table (item_id uuid, description text, quantity numeric, taxable numeric, cost numeric)
language sql stable security definer set search_path = pg_catalog, public as $$
  with kinds as (
    select case p_side when 'sales' then 'invoice' else 'bill' end as plus,
           case p_side when 'sales' then 'creditNote' else 'debitNote' end as minus
  ), traded as (
    select d.id, d.kind = k.plus or d.returns_stock as moves_goods,
           case when e.source_type in (k.plus, k.minus || '.cancelled') then 1 else -1 end as sign
    from kinds k
    join journal_entries e on e.source_type in (k.plus, k.minus, k.plus || '.cancelled', k.minus || '.cancelled')
    join documents d on d.org_id = e.org_id and d.id = e.source_id
      and (e.id = d.entry_id or e.reverses_id = d.entry_id)
    where e.org_id = (select app_org_id()) and e.date between p_from and p_to
      and ((select app_all_branches()) or d.branch_id = any ((select app_branch_ids())::uuid[]))
  )
  select l.item_id, case when l.item_id is null then l.description end,
         sum(t.sign * l.quantity), sum(t.sign * l.taxable),
         sum(case when t.moves_goods then t.sign * l.cost else 0 end)
  from traded t join document_lines l on l.document_id = t.id
  where l.org_id = (select app_org_id())
  group by 1, 2
$$;
