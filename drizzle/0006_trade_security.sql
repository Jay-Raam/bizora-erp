-- Customers, items, documents, money and stock: who sees what, and what can never change.

alter table contacts enable row level security;--> statement-breakpoint
alter table items enable row level security;--> statement-breakpoint
alter table item_gst_rates enable row level security;--> statement-breakpoint
alter table documents enable row level security;--> statement-breakpoint
alter table document_lines enable row level security;--> statement-breakpoint
alter table payments enable row level security;--> statement-breakpoint
alter table settlements enable row level security;--> statement-breakpoint
alter table branch_stock enable row level security;--> statement-breakpoint
alter table stock_movements enable row level security;--> statement-breakpoint
alter table stock_adjustments enable row level security;--> statement-breakpoint
alter table stock_transfers enable row level security;--> statement-breakpoint

grant update (address) on branches to keel_app;--> statement-breakpoint
grant update (holds_money) on accounts to keel_app;--> statement-breakpoint
update accounts set holds_money = true where system_key in ('cash', 'bank');--> statement-breakpoint

-- Goods can be sent to a branch the sender has no role in, so everyone may know its name and GSTIN.
create function organisation_branches() returns table
  (id uuid, name text, code text, state_code text, gstin text, address text, open boolean)
language sql stable security definer set search_path = pg_catalog, public as $$
  select b.id, b.name, b.code, b.state_code, b.gstin, b.address, b.closed_at is null
  from branches b where b.org_id = app_org_id()
    and exists (select 1 from memberships m where m.org_id = b.org_id and m.user_id = app_user_id())
  order by b.name
$$;--> statement-breakpoint
revoke execute on function organisation_branches() from public;--> statement-breakpoint
grant execute on function organisation_branches() to keel_app;--> statement-breakpoint

-- Shared by every branch of the organisation.
grant select, insert on contacts to keel_app;--> statement-breakpoint
grant update (name, is_customer, is_vendor, gstin, state_code, address, email, phone, terms_days, closed_at) on contacts to keel_app;--> statement-breakpoint
create policy app_contacts on contacts to keel_app
  using (org_id = app_org_id()) with check (org_id = app_org_id());--> statement-breakpoint
grant select, insert on items to keel_app;--> statement-breakpoint
grant update (name, unit, hsn, sale_rate, purchase_rate, reorder_level, closed_at) on items to keel_app;--> statement-breakpoint
create policy app_items on items to keel_app
  using (org_id = app_org_id()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
grant select, insert on item_gst_rates to keel_app;--> statement-breakpoint
grant update (rate) on item_gst_rates to keel_app;--> statement-breakpoint
create policy app_item_gst_rates on item_gst_rates to keel_app
  using (org_id = app_org_id()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

-- Belonging to a branch.
grant select, insert, update on documents to keel_app;--> statement-breakpoint
create policy app_documents on documents to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint
grant select, insert, delete on document_lines to keel_app;--> statement-breakpoint
grant update (cost) on document_lines to keel_app;--> statement-breakpoint
create policy app_document_lines on document_lines to keel_app using (
  org_id = app_org_id() and exists (select 1 from documents d where d.id = document_id)
) with check (
  org_id = app_org_id() and exists (select 1 from documents d where d.id = document_id)
);--> statement-breakpoint
grant select, insert on payments to keel_app;--> statement-breakpoint
grant update (number, used, status, entry_id) on payments to keel_app;--> statement-breakpoint
create policy app_payments on payments to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint
grant select, insert on settlements to keel_app;--> statement-breakpoint
grant update (undone_at) on settlements to keel_app;--> statement-breakpoint
create policy app_settlements on settlements to keel_app using (
  org_id = app_org_id() and exists (select 1 from documents d where d.id = document_id)
) with check (
  org_id = app_org_id() and exists (select 1 from documents d where d.id = document_id)
);--> statement-breakpoint
grant select, insert on branch_stock to keel_app;--> statement-breakpoint
grant update (quantity, value) on branch_stock to keel_app;--> statement-breakpoint
create policy app_branch_stock on branch_stock to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint
grant select, insert on stock_movements to keel_app;--> statement-breakpoint
create policy app_stock_movements on stock_movements to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint
grant select, insert on stock_adjustments to keel_app;--> statement-breakpoint
grant update (number, amount, status, entry_id) on stock_adjustments to keel_app;--> statement-breakpoint
create policy app_stock_adjustments on stock_adjustments to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint
-- Both branches see a transfer. Only the sending branch can start one.
grant select, insert on stock_transfers to keel_app;--> statement-breakpoint
grant update (status, received_on, received_by, received_entry_id) on stock_transfers to keel_app;--> statement-breakpoint
create policy app_stock_transfers on stock_transfers to keel_app
  using (org_id = app_org_id() and (app_sees_branch(from_branch_id) or app_sees_branch(to_branch_id)))
  with check (org_id = app_org_id() and (app_sees_branch(from_branch_id) or app_sees_branch(to_branch_id)));--> statement-breakpoint

create trigger stock_movements_add_only before update or delete or truncate on stock_movements
  for each statement execute function refuse_change();--> statement-breakpoint

-- An issued document stays as it was given to the other party. Only what is still owed, and
-- whether it was closed or cancelled, can change.
create function document_issued() returns trigger language plpgsql as $$
begin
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
create trigger document_issued before update on documents
  for each row execute function document_issued();--> statement-breakpoint

create function document_line_issued() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare current_status text;
begin
  select status into current_status from documents where id = coalesce(new.document_id, old.document_id);
  if current_status not in ('draft', 'approval') then
    raise exception 'The lines of an issued document cannot be changed' using errcode = 'KL005';
  end if;
  return coalesce(new, old);
end $$;--> statement-breakpoint
create trigger document_line_issued before insert or update or delete on document_lines
  for each row execute function document_line_issued();--> statement-breakpoint

create trigger document_lines_no_truncate before truncate on document_lines
  for each statement execute function refuse_change();--> statement-breakpoint

-- More accounts that the app posts to -----------------------------------

create function add_trade_accounts(p_org uuid) returns void language sql as $$
  insert into accounts (org_id, code, name, type, system_key) values
    (p_org, '2130', 'GST payable under reverse charge', 'liability', 'reverse_charge'),
    (p_org, '5050', 'Stock differences', 'expense', 'stock_differences')
  on conflict do nothing;
  update accounts set holds_money = true where org_id = p_org and system_key in ('cash', 'bank');
$$;--> statement-breakpoint
grant execute on function add_trade_accounts(uuid) to keel_app;--> statement-breakpoint
select add_trade_accounts(id) from organisations;--> statement-breakpoint

insert into roles (org_id, name, description)
  select id, 'Purchasing', 'Orders from vendors and enters bills' from organisations
  on conflict do nothing;--> statement-breakpoint

insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, p.permission from roles r join (values
    ('Admin', 'receipt.create'), ('Admin', 'bill.view'), ('Admin', 'bill.create'), ('Admin', 'payment.create'),
    ('Admin', 'contact.manage'), ('Admin', 'item.manage'), ('Admin', 'stock.view'), ('Admin', 'stock.adjust'),
    ('Admin', 'stock.transfer'),
    ('Accountant', 'receipt.create'), ('Accountant', 'bill.view'), ('Accountant', 'bill.create'),
    ('Accountant', 'payment.create'), ('Accountant', 'contact.manage'), ('Accountant', 'item.manage'),
    ('Accountant', 'stock.view'), ('Accountant', 'stock.adjust'),
    ('Branch manager', 'receipt.create'), ('Branch manager', 'bill.view'), ('Branch manager', 'bill.create'),
    ('Branch manager', 'contact.manage'), ('Branch manager', 'stock.view'), ('Branch manager', 'stock.adjust'),
    ('Branch manager', 'stock.transfer'),
    ('Sales', 'contact.manage'), ('Sales', 'stock.view'),
    ('Purchasing', 'bill.view'), ('Purchasing', 'bill.create'), ('Purchasing', 'contact.manage'),
    ('Purchasing', 'stock.view'), ('Purchasing', 'stock.transfer'),
    ('Auditor', 'bill.view'), ('Auditor', 'stock.view'),
    ('Viewer', 'bill.view'), ('Viewer', 'stock.view')
  ) as p (role, permission) on p.role = r.name
  on conflict do nothing;
