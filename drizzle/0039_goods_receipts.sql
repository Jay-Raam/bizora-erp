-- Goods that came before their bill are owed to nobody yet. They are kept apart in the books.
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
  update accounts set holds_money = true where org_id = p_org and system_key in ('cash', 'bank');
$$;--> statement-breakpoint
select add_trade_accounts(id) from organisations;--> statement-breakpoint

-- A goods receipt is closed by its bill, and opens again when that bill is cancelled.
create or replace function document_issued() returns trigger language plpgsql as $$
begin
  if old.kind = 'goodsReceipt' and old.status = 'closed' and new.status = 'open'
    and to_jsonb(new) - 'status' = to_jsonb(old) - 'status' then
    return new;
  end if;
  if old.status in ('closed', 'cancelled', 'discarded') and new is distinct from old then
    raise exception 'A finished document cannot be changed' using errcode = 'KL005';
  end if;
  if old.status = 'open' and (
    to_jsonb(new) - '{settled,status}'::text[] <> to_jsonb(old) - '{settled,status}'::text[]
    or new.status not in ('open', 'closed', 'cancelled')
  ) then
    raise exception 'An issued document cannot be changed' using errcode = 'KL005';
  end if;
  return new;
end $$;--> statement-breakpoint

-- Whoever could work with purchase orders can receive their goods.
insert into role_permissions (org_id, role_id, permission)
  select org_id, role_id, replace(permission, 'purchaseOrder.', 'goodsReceipt.')
  from role_permissions
  where permission like 'purchaseOrder.%' and permission <> 'purchaseOrder.approve'
on conflict do nothing;
