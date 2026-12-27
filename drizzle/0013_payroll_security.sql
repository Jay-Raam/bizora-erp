-- Salaries. Three walls: a service checks the right, it then opens "app.pay" for its own transaction,
-- and the rows of other organisations and branches stay hidden as everywhere else.

create function app_pay_open() returns boolean language sql stable
  as $$ select coalesce(current_setting('app.pay', true), '') = 'on' $$;--> statement-breakpoint
-- True for the employee record of the person who is signed in.
create function is_me(p_employee uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from employees where id = p_employee and org_id = app_org_id() and user_id = app_user_id())
$$;--> statement-breakpoint
revoke execute on function is_me(uuid) from public;--> statement-breakpoint
grant execute on function app_pay_open(), is_me(uuid) to keel_app;--> statement-breakpoint

alter table pay_settings enable row level security;--> statement-breakpoint
alter table pay_rules enable row level security;--> statement-breakpoint
alter table pay_components enable row level security;--> statement-breakpoint
alter table pay_profiles enable row level security;--> statement-breakpoint
alter table salaries enable row level security;--> statement-breakpoint
alter table pay_extras enable row level security;--> statement-breakpoint
alter table staff_loans enable row level security;--> statement-breakpoint
alter table tax_declarations enable row level security;--> statement-breakpoint
alter table pay_runs enable row level security;--> statement-breakpoint
alter table salary_payments enable row level security;--> statement-breakpoint
alter table payslips enable row level security;--> statement-breakpoint

-- Settings of the whole organisation. Everyone may read the names of the parts and the rates.
grant select, insert, update on pay_settings to keel_app;--> statement-breakpoint
grant select, insert on pay_rules, pay_components to keel_app;--> statement-breakpoint
grant update (values) on pay_rules to keel_app;--> statement-breakpoint
grant update (name, is_wage, position, closed_at) on pay_components to keel_app;--> statement-breakpoint
create policy app_pay_settings on pay_settings to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_pay_rules on pay_rules to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_pay_components on pay_components to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

-- What belongs to one person.
grant select, insert on pay_profiles, salaries, pay_extras, staff_loans, tax_declarations to keel_app;--> statement-breakpoint
grant update (pan, pan_end, account_number, account_end, ifsc, uan, esi_number, pf, pf_on_all, pension, esi,
  professional_tax, disabled) on pay_profiles to keel_app;--> statement-breakpoint
grant update (status) on salaries to keel_app;--> statement-breakpoint
grant update (removed_at) on pay_extras to keel_app;--> statement-breakpoint
grant update (paid_back, entry_id) on staff_loans to keel_app;--> statement-breakpoint
grant update (regime, deductions, earlier_income, earlier_tax) on tax_declarations to keel_app;--> statement-breakpoint
create policy app_pay_profiles on pay_profiles to keel_app
  using (org_id = app_org_id() and ((app_pay_open() and exists (select 1 from employees e where e.id = employee_id)) or is_me(employee_id)))
  with check (org_id = app_org_id() and app_pay_open() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_salaries on salaries to keel_app
  using (org_id = app_org_id() and ((app_pay_open() and exists (select 1 from employees e where e.id = employee_id))))
  with check (org_id = app_org_id() and app_pay_open() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_pay_extras on pay_extras to keel_app
  using (org_id = app_org_id() and ((app_pay_open() and exists (select 1 from employees e where e.id = employee_id))))
  with check (org_id = app_org_id() and app_pay_open() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_staff_loans on staff_loans to keel_app
  using (org_id = app_org_id() and ((app_pay_open() and exists (select 1 from employees e where e.id = employee_id)) or is_me(employee_id)))
  with check (org_id = app_org_id() and app_pay_open() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_tax_declarations on tax_declarations to keel_app
  using (org_id = app_org_id() and ((app_pay_open() and exists (select 1 from employees e where e.id = employee_id))))
  with check (org_id = app_org_id() and app_pay_open() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint

-- Pay runs are for the whole organisation. A payslip is also for the person, once it is finished.
grant select, insert on pay_runs, salary_payments, payslips to keel_app;--> statement-breakpoint
grant update (status, version, rules, left_out, people, gross, net, cost, finished_at, entry_id) on pay_runs to keel_app;--> statement-breakpoint
grant update (entry_id) on salary_payments to keel_app;--> statement-breakpoint
grant update (finished, payment_id) on payslips to keel_app;--> statement-breakpoint
grant delete on payslips to keel_app;--> statement-breakpoint
create policy app_pay_runs on pay_runs to keel_app using (org_id = app_org_id() and app_pay_open() and app_all_branches());--> statement-breakpoint
create policy app_salary_payments on salary_payments to keel_app using (org_id = app_org_id() and app_pay_open() and app_all_branches());--> statement-breakpoint
create policy app_payslips on payslips to keel_app
  using (org_id = app_org_id() and ((app_pay_open() and app_sees_branch(branch_id)) or (finished and is_me(employee_id))))
  with check (org_id = app_org_id() and app_pay_open() and app_all_branches());--> statement-breakpoint

-- A month that is being approved or is finished ---------------------------

-- Changes share this lock and a pay run takes it alone, so a change is either in the run or refused.
create function pay_lock_key(p_org uuid) returns bigint
language sql immutable as $$ select hashtextextended('payroll|' || p_org, 0) $$;--> statement-breakpoint

create function check_pay_month_open(p_org uuid, p_month text) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform pg_advisory_xact_lock_shared(pay_lock_key(p_org));
  if exists (select 1 from pay_runs where org_id = p_org and status in ('approval', 'finished') and month >= p_month) then
    raise exception 'The payroll of % is finished', p_month using errcode = 'KL009';
  end if;
end $$;--> statement-breakpoint
revoke execute on function check_pay_month_open(uuid, text) from public;--> statement-breakpoint
grant execute on function check_pay_month_open(uuid, text), pay_lock_key(uuid) to keel_app;--> statement-breakpoint

create function salary_month_open() returns trigger language plpgsql as $$
begin
  if new.status = 'approved' or (tg_op = 'UPDATE' and old.status = 'approved') then
    perform check_pay_month_open(new.org_id, to_char(new.starts_on, 'YYYY-MM'));
  end if;
  if tg_op = 'UPDATE' and old.status = 'stopped' then
    raise exception 'A finished request cannot be changed' using errcode = 'KL005';
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger salary_month_open before insert or update on salaries
  for each row execute function salary_month_open();--> statement-breakpoint
create function extra_month_open() returns trigger language plpgsql as $$
begin
  perform check_pay_month_open(new.org_id, new.month);
  return new;
end $$;--> statement-breakpoint
create trigger extra_month_open before insert or update on pay_extras
  for each row execute function extra_month_open();--> statement-breakpoint
create function loan_month_open() returns trigger language plpgsql as $$
begin
  perform check_pay_month_open(new.org_id, to_char(new.given_on, 'YYYY-MM'));
  return new;
end $$;--> statement-breakpoint
create trigger loan_month_open before insert on staff_loans
  for each row execute function loan_month_open();--> statement-breakpoint

create function pay_run_step() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform pg_advisory_xact_lock(pay_lock_key(new.org_id));
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock_shared(attendance_lock_key(new.org_id, new.month));
    if not exists (select 1 from attendance_months where org_id = new.org_id and month = new.month and reopened_at is null) then
      raise exception 'The attendance of % is not closed', new.month using errcode = 'KL009';
    end if;
    if exists (select 1 from pay_runs where org_id = new.org_id and status <> 'discarded'
               and (month >= new.month or status <> 'finished')) then
      raise exception 'Months are paid one after the other' using errcode = 'KL009';
    end if;
    return new;
  end if;
  if old.status in ('finished', 'discarded') then
    raise exception 'A finished payroll cannot be changed' using errcode = 'KL005';
  end if;
  if old.status = 'approval' and (new.gross, new.net, new.cost, new.people, new.rules) is distinct from
     (old.gross, old.net, old.cost, old.people, old.rules) then
    raise exception 'A payroll in approval cannot be changed' using errcode = 'KL005';
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger pay_run_step before insert or update on pay_runs
  for each row execute function pay_run_step();--> statement-breakpoint

create function payslip_step() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare run_status text;
begin
  if tg_op = 'UPDATE' and old.finished then
    if old.payment_id is not null or to_jsonb(new) - 'payment_id' is distinct from to_jsonb(old) - 'payment_id' then
      raise exception 'A finished payslip cannot be changed' using errcode = 'KL005';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(new) - 'finished' is distinct from to_jsonb(old) - 'finished' then
      raise exception 'A payslip is worked out again, never changed' using errcode = 'KL005';
    end if;
    return new;
  end if;
  select status into run_status from pay_runs where id = coalesce(new.run_id, old.run_id);
  if run_status <> 'draft' then
    raise exception 'A payslip belongs to its payroll' using errcode = 'KL005';
  end if;
  return coalesce(new, old);
end $$;--> statement-breakpoint
create trigger payslip_step before insert or update or delete on payslips
  for each row execute function payslip_step();--> statement-breakpoint
create trigger payslips_no_truncate before truncate on payslips
  for each statement execute function refuse_change();--> statement-breakpoint
create trigger pay_runs_no_delete before delete or truncate on pay_runs
  for each statement execute function refuse_change();--> statement-breakpoint

-- Attendance stays closed while a payroll uses it.
create function attendance_not_paid() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.reopened_at is not null and exists (
    select 1 from pay_runs where org_id = new.org_id and month = new.month and status <> 'discarded') then
    raise exception 'A payroll uses the attendance of %', new.month using errcode = 'KL009';
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger attendance_not_paid before update on attendance_months
  for each row execute function attendance_not_paid();--> statement-breakpoint

-- What an organisation starts with ----------------------------------------
-- The rates come from secondary sources and have to be checked before the first payroll.

create function add_pay_defaults(p_org uuid) returns void language sql as $$
  -- The next free code, in case the organisation already uses this one for something else.
  insert into accounts (org_id, code, name, type, system_key)
    select p_org, (select c::text from generate_series(wanted.code, wanted.code + 60) c
      where not exists (select 1 from accounts a where a.org_id = p_org and a.code = c::text) order by c limit 1),
      wanted.name, wanted.type, wanted.system_key
    from (values (1410, 'Loans to staff', 'asset', 'staff_loans'),
      (2230, 'Professional tax payable', 'liability', 'professional_tax'),
      (5210, 'Employer''s PF and ESI', 'expense', 'employer_contributions')) wanted (code, name, type, system_key)
    on conflict (org_id, system_key) do nothing;
  insert into pay_components (org_id, name, is_wage, position) values
    (p_org, 'Basic', true, 1), (p_org, 'Dearness allowance', true, 2), (p_org, 'House rent allowance', false, 3),
    (p_org, 'Conveyance', false, 4), (p_org, 'Special allowance', true, 5)
  on conflict do nothing;
  insert into pay_rules (org_id, kind, place, starts_on, values) values
    (p_org, 'pf', '', '2014-09-01', '{"limit":1500000,"employee":1200,"employer":1200,"pension":833,"insurance":50,"admin":50}'),
    (p_org, 'pf', '', '2026-09-17', '{"limit":2500000,"employee":1200,"employer":1200,"pension":833,"insurance":50,"admin":50}'),
    (p_org, 'esi', '', '2019-07-01', '{"limit":2100000,"limitDisabled":2500000,"employee":75,"employer":325}'),
    (p_org, 'tax', '', '2026-04-01', '{"new":{"slabs":[{"above":40000000,"rate":500},{"above":80000000,"rate":1000},{"above":120000000,"rate":1500},{"above":160000000,"rate":2000},{"above":200000000,"rate":2500},{"above":240000000,"rate":3000}],"standardDeduction":7500000,"rebateUpTo":120000000,"rebateMost":6000000,"rebateRelief":true,"surcharge":[{"above":500000000,"rate":1000},{"above":1000000000,"rate":1500},{"above":2000000000,"rate":2500}]},"old":{"slabs":[{"above":25000000,"rate":500},{"above":50000000,"rate":2000},{"above":100000000,"rate":3000}],"slabs60":[{"above":30000000,"rate":500},{"above":50000000,"rate":2000},{"above":100000000,"rate":3000}],"slabs80":[{"above":50000000,"rate":2000},{"above":100000000,"rate":3000}],"standardDeduction":5000000,"rebateUpTo":50000000,"rebateMost":1250000,"rebateRelief":false,"surcharge":[{"above":500000000,"rate":1000},{"above":1000000000,"rate":1500},{"above":2000000000,"rate":2500},{"above":5000000000,"rate":3700}]},"cess":400,"withoutPan":2000}'),
    (p_org, 'pt', 'Tamil Nadu, Greater Chennai', '2024-10-01', '{"period":"half","slabs":[{"above":2100000,"amount":18000},{"above":3000000,"amount":42500},{"above":4500000,"amount":93000},{"above":6000000,"amount":102500},{"above":7500000,"amount":125000}]}'),
    (p_org, 'pt', 'Karnataka', '2025-04-01', '{"period":"month","slabs":[{"above":2499999,"amount":20000,"february":30000}]}'),
    (p_org, 'pt', 'Kerala', '2024-10-01', '{"period":"half","slabs":[{"above":1199999,"amount":12000},{"above":1799999,"amount":18000},{"above":2999999,"amount":30000},{"above":4499999,"amount":45000},{"above":5999999,"amount":60000},{"above":7499999,"amount":75000},{"above":9999999,"amount":100000},{"above":12499999,"amount":125000}]}'),
    (p_org, 'pt', 'Andhra Pradesh', '2024-04-01', '{"period":"month","slabs":[{"above":1500000,"amount":15000},{"above":2000000,"amount":20000}]}'),
    (p_org, 'pt', 'Telangana', '2024-04-01', '{"period":"month","slabs":[{"above":1500000,"amount":15000},{"above":2000000,"amount":20000}]}'),
    (p_org, 'pt', 'Maharashtra', '2024-04-01', '{"period":"month","slabs":[{"above":750000,"amount":17500},{"above":1000000,"amount":20000,"february":30000}]}')
  on conflict do nothing
$$;--> statement-breakpoint
grant execute on function add_pay_defaults(uuid) to keel_app;--> statement-breakpoint
select add_pay_defaults(id) from organisations;--> statement-breakpoint

insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, p.permission from roles r join (values
    ('Admin', 'salary.change'), ('Admin', 'payroll.run'), ('Admin', 'payroll.setup'),
    ('Payroll', 'salary.change'), ('Payroll', 'payroll.run'), ('Payroll', 'payroll.setup')
  ) as p (role, permission) on p.role = r.name
  on conflict do nothing;
