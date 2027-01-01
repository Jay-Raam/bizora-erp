-- The app itself now posts to the two accounts for depreciation, so new organisations get them so.
create or replace function add_starter_accounts(p_org uuid) returns void language sql as $$
  insert into accounts (org_id, code, name, type, system_key) values
    (p_org, '1000', 'Cash', 'asset', 'cash'),
    (p_org, '1010', 'Bank', 'asset', 'bank'),
    (p_org, '1100', 'Receivables', 'asset', 'receivables'),
    (p_org, '1200', 'Inventory', 'asset', 'inventory'),
    (p_org, '1300', 'Input CGST', 'asset', 'input_cgst'),
    (p_org, '1310', 'Input SGST', 'asset', 'input_sgst'),
    (p_org, '1320', 'Input IGST', 'asset', 'input_igst'),
    (p_org, '1400', 'Advances paid', 'asset', null),
    (p_org, '1500', 'Furniture and equipment', 'asset', null),
    (p_org, '1590', 'Accumulated depreciation', 'asset', 'accumulated_depreciation'),
    (p_org, '1900', 'Between branches', 'asset', 'between_branches'),
    (p_org, '2000', 'Payables', 'liability', 'payables'),
    (p_org, '2100', 'Output CGST', 'liability', 'output_cgst'),
    (p_org, '2110', 'Output SGST', 'liability', 'output_sgst'),
    (p_org, '2120', 'Output IGST', 'liability', 'output_igst'),
    (p_org, '2200', 'Salaries payable', 'liability', 'salaries_payable'),
    (p_org, '2210', 'PF and ESI payable', 'liability', 'pf_esi_payable'),
    (p_org, '2220', 'Tax deducted, payable', 'liability', 'tds_payable'),
    (p_org, '2300', 'Loans', 'liability', null),
    (p_org, '3000', 'Owner''s capital', 'equity', null),
    (p_org, '3100', 'Profit kept from earlier years', 'equity', 'retained_earnings'),
    (p_org, '4000', 'Sales', 'income', 'sales'),
    (p_org, '4100', 'Other income', 'income', null),
    (p_org, '5000', 'Cost of goods sold', 'expense', 'cost_of_goods'),
    (p_org, '5100', 'Rent', 'expense', null),
    (p_org, '5200', 'Salaries', 'expense', 'salaries'),
    (p_org, '5300', 'Electricity and internet', 'expense', null),
    (p_org, '5400', 'Travel', 'expense', null),
    (p_org, '5500', 'Transport', 'expense', null),
    (p_org, '5600', 'Office supplies', 'expense', null),
    (p_org, '5700', 'Bank charges', 'expense', null),
    (p_org, '5800', 'Depreciation', 'expense', 'depreciation'),
    (p_org, '5900', 'Other expenses', 'expense', null),
    (p_org, '5950', 'Rounding', 'expense', 'rounding')
$$;--> statement-breakpoint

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
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Accumulated depreciation', 'asset', 'accumulated_depreciation'
    from generate_series(1590, 1899) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'accumulated_depreciation')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Depreciation', 'expense', 'depreciation'
    from generate_series(5800, 5899) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'depreciation')
    order by n limit 1
  on conflict do nothing;
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, n::text, 'Profit or loss on assets', 'income', 'asset_result'
    from generate_series(4200, 4999) n
    where not exists (select 1 from accounts where org_id = p_org and code = n::text)
      and not exists (select 1 from accounts where org_id = p_org and system_key = 'asset_result')
    order by n limit 1
  on conflict do nothing;
  update accounts set holds_money = true where org_id = p_org and system_key in ('cash', 'bank');
$$;--> statement-breakpoint

-- Who has these accounts from the start keeps using the same ones.
update accounts a set system_key = k.key
  from (values ('Accumulated depreciation', 'asset', 'accumulated_depreciation'),
    ('Depreciation', 'expense', 'depreciation')) k(name, type, key)
  where a.id = (select f.id from accounts f where f.org_id = a.org_id and f.name = k.name
      and f.type = k.type and f.system_key is null and f.closed_at is null
      and f.branch_ids is null and not f.holds_money order by f.code limit 1)
    and not exists (select 1 from accounts o where o.org_id = a.org_id and o.system_key = k.key);--> statement-breakpoint
select add_trade_accounts(id) from organisations;--> statement-breakpoint

alter table assets enable row level security;--> statement-breakpoint
grant select, insert on assets to keel_app;--> statement-breakpoint
-- The branch is missing here on purpose: an asset stays where its entries are.
grant update (account_id, name, number, note, used_from, cost, residual, method, life_months, rate,
  opening, opening_on, gone_on, gone_how, gone_price) on assets to keel_app;--> statement-breakpoint
create policy app_assets on assets to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint

-- What is booked can only be undone, never changed.
alter table asset_runs enable row level security;--> statement-breakpoint
grant select, insert on asset_runs to keel_app;--> statement-breakpoint
grant update (cancelled_at) on asset_runs to keel_app;--> statement-breakpoint
create policy app_asset_runs on asset_runs to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint

alter table asset_run_lines enable row level security;--> statement-breakpoint
grant select, insert on asset_run_lines to keel_app;--> statement-breakpoint
create policy app_asset_run_lines on asset_run_lines to keel_app
  using (org_id = (select app_org_id()) and exists (select 1 from asset_runs r where r.id = run_id))
  with check (org_id = (select app_org_id()) and exists (select 1 from asset_runs r where r.id = run_id));--> statement-breakpoint

-- Whoever wrote depreciation as a journal until now.
insert into role_permissions (org_id, role_id, permission)
  select org_id, role_id, replace(permission, 'journal.', 'asset.')
  from role_permissions
  where permission like 'journal.%' and permission <> 'journal.approve'
on conflict do nothing;
