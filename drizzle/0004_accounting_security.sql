-- The rules of the books, enforced by PostgreSQL whatever the application does.

alter table accounts enable row level security;--> statement-breakpoint
alter table number_series enable row level security;--> statement-breakpoint
alter table journal_entries enable row level security;--> statement-breakpoint
alter table journal_lines enable row level security;--> statement-breakpoint
alter table journals enable row level security;--> statement-breakpoint
alter table closings enable row level security;--> statement-breakpoint
alter table approval_rules enable row level security;--> statement-breakpoint
alter table approval_requests enable row level security;--> statement-breakpoint
alter table approval_tasks enable row level security;--> statement-breakpoint
alter table stand_ins enable row level security;--> statement-breakpoint

-- True for rows of a branch in view. Rows with no branch need access to all branches.
create function app_sees_branch(p_branch uuid) returns boolean language sql stable
  as $$ select app_all_branches() or coalesce(p_branch = any(app_branch_ids()), false) $$;--> statement-breakpoint
grant execute on function app_sees_branch(uuid) to keel_app;--> statement-breakpoint

grant update (closed_through) on organisations to keel_app;--> statement-breakpoint

grant select, insert on accounts to keel_app;--> statement-breakpoint
grant update (name, description, closed_at) on accounts to keel_app;--> statement-breakpoint
create policy app_accounts on accounts to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

grant select, insert on number_series to keel_app;--> statement-breakpoint
grant update (last_number) on number_series to keel_app;--> statement-breakpoint
create policy app_number_series on number_series to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint

-- Posted entries: no update or delete is granted to anyone.
grant select, insert on journal_entries, journal_lines to keel_app;--> statement-breakpoint
create policy app_journal_entries on journal_entries to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint
create policy app_journal_lines on journal_lines to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint

grant select, insert on journals to keel_app;--> statement-breakpoint
grant update (branch_id, date, memo, lines, amount, status, version, entry_id) on journals to keel_app;--> statement-breakpoint
create policy app_journals on journals to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint

grant select, insert on closings to keel_app;--> statement-breakpoint
grant update (status) on closings to keel_app;--> statement-breakpoint
create policy app_closings on closings to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

grant select, insert on approval_rules to keel_app;--> statement-breakpoint
grant update (name, position, conditions, steps, active, deleted_at) on approval_rules to keel_app;--> statement-breakpoint
create policy app_approval_rules on approval_rules to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

grant select, insert on approval_requests to keel_app;--> statement-breakpoint
grant update (current_step, status, step_started_at, due_at, remind_at, finished_at) on approval_requests to keel_app;--> statement-breakpoint
create policy app_approval_requests on approval_requests to keel_app
  using (org_id = app_org_id() and app_sees_branch(branch_id))
  with check (org_id = app_org_id() and app_sees_branch(branch_id));--> statement-breakpoint

grant select, insert on approval_tasks to keel_app;--> statement-breakpoint
grant update (decision, decided_by, decided_at, comment, escalated) on approval_tasks to keel_app;--> statement-breakpoint
create policy app_approval_tasks on approval_tasks to keel_app using (
  org_id = app_org_id() and exists (select 1 from approval_requests r where r.id = request_id)
) with check (
  org_id = app_org_id() and exists (select 1 from approval_requests r where r.id = request_id)
);--> statement-breakpoint

grant select, insert on stand_ins to keel_app;--> statement-breakpoint
grant update (cancelled_at) on stand_ins to keel_app;--> statement-breakpoint
create policy app_stand_ins_read on stand_ins for select to keel_app using (org_id = app_org_id());--> statement-breakpoint
-- Only the person who is away can name a stand-in.
create policy app_stand_ins_add on stand_ins for insert to keel_app
  with check (org_id = app_org_id() and user_id = app_user_id());--> statement-breakpoint
create policy app_stand_ins_cancel on stand_ins for update to keel_app
  using (org_id = app_org_id() and user_id = app_user_id());--> statement-breakpoint

-- Posting ---------------------------------------------------------------

create function journal_entry_start() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare closed date;
begin
  -- Sharing the row makes closing the books wait for entries that are being posted, and the
  -- other way round, so nothing slips into a day that is just being closed.
  select closed_through into closed from organisations where id = new.org_id for share;
  if new.date <= closed then
    raise exception 'The books are closed up to %', closed using errcode = 'KL003';
  end if;
  new.posted_by := app_user_id();
  new.posted_at := clock_timestamp();
  new.transaction_id := pg_current_xact_id()::text;
  return new;
end $$;--> statement-breakpoint
create trigger journal_entry_start before insert on journal_entries
  for each row execute function journal_entry_start();--> statement-breakpoint

create function journal_line_start() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
declare entry journal_entries;
begin
  select * into entry from journal_entries where id = new.entry_id and org_id = new.org_id;
  if entry.transaction_id is distinct from pg_current_xact_id()::text then
    raise exception 'A posted entry cannot get more lines' using errcode = 'KL004';
  end if;
  new.date := entry.date;
  return new;
end $$;--> statement-breakpoint
create trigger journal_line_start before insert on journal_lines
  for each row execute function journal_line_start();--> statement-breakpoint

-- Runs when the transaction commits, once every line is there.
create function journal_entry_balanced() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if (select count(*) from journal_lines where entry_id = new.id) < 2 or exists (
    select 1 from journal_lines where entry_id = new.id
    group by branch_id having sum(debit) <> sum(credit)
  ) then
    raise exception 'Entry % does not balance', new.number using errcode = 'KL002';
  end if;
  return null;
end $$;--> statement-breakpoint
create constraint trigger journal_entry_balanced after insert on journal_entries
  deferrable initially deferred for each row execute function journal_entry_balanced();--> statement-breakpoint

create trigger journal_entries_add_only before update or delete or truncate on journal_entries
  for each statement execute function refuse_change();--> statement-breakpoint
create trigger journal_lines_add_only before update or delete or truncate on journal_lines
  for each statement execute function refuse_change();--> statement-breakpoint

-- A journal that is posted or discarded stays as it is.
create function journal_finished() returns trigger language plpgsql as $$
begin
  if old.status in ('posted', 'discarded') then
    raise exception 'A finished journal cannot be changed' using errcode = 'KL005';
  end if;
  if (new.status = 'posted') <> (new.entry_id is not null) then
    raise exception 'A journal is posted exactly when it has a ledger entry' using errcode = 'KL005';
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger journal_finished before update on journals
  for each row execute function journal_finished();--> statement-breakpoint

-- A decision, once made, stays.
create function approval_decided() returns trigger language plpgsql as $$
begin
  if old.decision is not null then
    raise exception 'This was already decided' using errcode = 'KL006';
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger approval_decided before update on approval_tasks
  for each row execute function approval_decided();--> statement-breakpoint

-- Background work -------------------------------------------------------
-- The background process works for no particular person. It may ask only which requests need
-- attention, and then opens each organisation by itself.

create function approvals_needing_attention() returns table (org_id uuid, request_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select r.org_id, r.id from approval_requests r
  where r.status = 'waiting' and (
    r.due_at <= now() or r.remind_at <= now()
    -- Everyone who was asked has left the organisation.
    or not exists (
      select 1 from approval_tasks t join memberships m on m.org_id = t.org_id and m.user_id = t.user_id
      where t.request_id = r.id and t.step = r.current_step and t.decision is null)
  )
  order by r.due_at nulls last limit 100
$$;--> statement-breakpoint
grant execute on function approvals_needing_attention() to keel_app;--> statement-breakpoint

drop policy app_email_outbox on email_outbox;--> statement-breakpoint
create policy app_email_outbox on email_outbox for insert to keel_app
  with check (app_user_id() is not null or app_org_id() is not null);--> statement-breakpoint

-- Starter chart of accounts --------------------------------------------
-- Used for new organisations, and below for the ones that already exist.

create function add_starter_accounts(p_org uuid) returns void language sql as $$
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
    (p_org, '1590', 'Accumulated depreciation', 'asset', null),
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
    (p_org, '5800', 'Depreciation', 'expense', null),
    (p_org, '5900', 'Other expenses', 'expense', null),
    (p_org, '5950', 'Rounding', 'expense', 'rounding')
$$;--> statement-breakpoint
grant execute on function add_starter_accounts(uuid) to keel_app;--> statement-breakpoint

select add_starter_accounts(id) from organisations;--> statement-breakpoint

-- The new rights, for starter roles in organisations that already exist.
insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, p.permission from roles r join (values
    ('Admin', 'accounting.view'), ('Admin', 'account.manage'), ('Admin', 'journal.create'),
    ('Admin', 'period.close'), ('Admin', 'approvalRule.manage'),
    ('Accountant', 'accounting.view'), ('Accountant', 'account.manage'),
    ('Accountant', 'journal.create'), ('Accountant', 'period.close'),
    ('Branch manager', 'accounting.view'), ('Auditor', 'accounting.view')
  ) as p (role, permission) on p.role = r.name
  on conflict do nothing;
