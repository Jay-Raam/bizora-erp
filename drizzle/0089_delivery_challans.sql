-- Goods that left before their invoice are still ours in the books, apart from the stock.
create or replace function add_trade_accounts(p_org uuid) returns void language sql as $$
  insert into accounts (org_id, code, name, type, system_key) values
    (p_org, '2130', 'GST payable under reverse charge', 'liability', 'reverse_charge'),
    (p_org, '5050', 'Stock differences', 'expense', 'stock_differences')
  on conflict do nothing;
  -- The first code that the organisation has not used itself.
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Goods received, not billed', 'liability', 'goods_received'
    from generate_series(2140, 2199) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'goods_received')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'TDS on bills, payable', 'liability', 'tds_vendors'
    from generate_series(2221, 2299) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'tds_vendors')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Goods sent, not invoiced', 'asset', 'goods_delivered'
    from generate_series(1210, 1299) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'goods_delivered')
    order by n limit 1
  on conflict do nothing;
  update accounts set holds_money = true where org_id = p_org and system_key in ('cash', 'bank');
$$;--> statement-breakpoint
select add_trade_accounts(id) from organisations;--> statement-breakpoint

-- As before. A delivery challan opens again when its invoice is cancelled, like a goods receipt.
create or replace function document_issued() returns trigger language plpgsql as $$
declare this_transaction text := pg_current_xact_id()::text;
begin
  if old.kind in ('purchaseOrder', 'bill')
    and (old.status = 'open' or (old.kind = 'purchaseOrder' and old.status = 'closed'))
    and (new.revision = old.revision + 1
      or (new.revision = old.revision and old.revised_in = this_transaction))
  then
    if (new.id, new.org_id, new.kind, new.branch_id, new.contact_id, new.number, new.self_number,
        new.status, new.settled - new.tds, new.source_id, new.tax_period, new.created_by)
      is distinct from
      (old.id, old.org_id, old.kind, old.branch_id, old.contact_id, old.number, old.self_number,
        old.status, old.settled - old.tds, old.source_id, old.tax_period, old.created_by)
      or (old.kind = 'bill' and new.date <> old.date)
    then
      raise exception 'This part of an issued document cannot be changed' using errcode = 'KL005';
    end if;
    new.revised_in := this_transaction;
    return new;
  end if;
  if old.kind in ('goodsReceipt', 'deliveryChallan') and old.status = 'closed' and new.status = 'open'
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

-- Whoever could work with sales orders can send their goods.
insert into role_permissions (org_id, role_id, permission)
  select org_id, role_id, replace(permission, 'salesOrder.', 'deliveryChallan.')
  from role_permissions
  where permission like 'salesOrder.%' and permission <> 'salesOrder.approve'
on conflict do nothing;
