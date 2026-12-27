-- Employees, working time and leave. Someone without HR rights still sees their own records.

alter table departments enable row level security;--> statement-breakpoint
alter table employees enable row level security;--> statement-breakpoint
alter table employee_postings enable row level security;--> statement-breakpoint
alter table employee_tasks enable row level security;--> statement-breakpoint
alter table shifts enable row level security;--> statement-breakpoint
alter table shift_assignments enable row level security;--> statement-breakpoint
alter table holidays enable row level security;--> statement-breakpoint
alter table punches enable row level security;--> statement-breakpoint
alter table attendance_corrections enable row level security;--> statement-breakpoint
alter table attendance_months enable row level security;--> statement-breakpoint
alter table attendance_days enable row level security;--> statement-breakpoint
alter table leave_types enable row level security;--> statement-breakpoint
alter table leave_entries enable row level security;--> statement-breakpoint
alter table leave_requests enable row level security;--> statement-breakpoint
alter table leave_days enable row level security;--> statement-breakpoint

-- Settings that every branch shares.
grant select, insert on departments, shifts, holidays, leave_types to keel_app;--> statement-breakpoint
grant update (name, closed_at) on departments to keel_app;--> statement-breakpoint
grant update (name, starts_at, ends_at, break_minutes, grace_minutes, full_day_minutes, half_day_minutes, off_days, is_default, closed_at) on shifts to keel_app;--> statement-breakpoint
grant delete on holidays to keel_app;--> statement-breakpoint
grant update (name, per_year, given, carry_max, closed_at) on leave_types to keel_app;--> statement-breakpoint
create policy app_departments on departments to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_shifts on shifts to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_holidays on holidays to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_leave_types on leave_types to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

-- People of the branches in view, and always oneself.
grant select, insert on employees to keel_app;--> statement-breakpoint
grant update (branch_id, name, email, user_id, phone, address, birth_date, emergency_name, emergency_phone,
  joined_on, probation_until, confirmed_on, resigned_on, last_day) on employees to keel_app;--> statement-breakpoint
create policy app_employees on employees to keel_app
  using (org_id = app_org_id() and (app_sees_branch(branch_id) or user_id = app_user_id()))
  with check (org_id = app_org_id() and (app_sees_branch(branch_id) or user_id = app_user_id()));--> statement-breakpoint

grant select, insert on employee_postings, employee_tasks, shift_assignments, punches, attendance_corrections,
  leave_entries, leave_requests, leave_days to keel_app;--> statement-breakpoint
grant update (done_at, done_by) on employee_tasks to keel_app;--> statement-breakpoint
grant update (shift_id) on shift_assignments to keel_app;--> statement-breakpoint
grant update (status) on attendance_corrections, leave_requests to keel_app;--> statement-breakpoint
grant update (active) on leave_days to keel_app;--> statement-breakpoint
create policy app_employee_postings on employee_postings to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_employee_tasks on employee_tasks to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_shift_assignments on shift_assignments to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_punches on punches to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_attendance_corrections on attendance_corrections to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_leave_entries on leave_entries to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_leave_requests on leave_requests to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
create policy app_leave_days on leave_days to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint

grant select, insert on attendance_months, attendance_days to keel_app;--> statement-breakpoint
grant update (reopened_at) on attendance_months to keel_app;--> statement-breakpoint
create policy app_attendance_months on attendance_months to keel_app using (org_id = app_org_id())
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_attendance_days on attendance_days to keel_app
  using (org_id = app_org_id() and exists (select 1 from employees e where e.id = employee_id))
  with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

create trigger punches_add_only before update or delete or truncate on punches
  for each statement execute function refuse_change();--> statement-breakpoint
create trigger leave_entries_add_only before update or delete or truncate on leave_entries
  for each statement execute function refuse_change();--> statement-breakpoint
create trigger attendance_days_add_only before update or delete or truncate on attendance_days
  for each statement execute function refuse_change();--> statement-breakpoint

-- Who reports to whom ------------------------------------------------------
-- A manager can work in a branch the person cannot see, so only the name and sign-in come out.

create function managers_of(p_employees uuid[]) returns table (employee_id uuid, manager_id uuid, name text, user_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct on (p.employee_id) p.employee_id, m.id, m.name, m.user_id
  from employee_postings p left join employees m on m.org_id = p.org_id and m.id = p.manager_id
  where p.org_id = app_org_id() and p.employee_id = any(p_employees)
    and p.starts_on <= (now() at time zone 'Asia/Kolkata')::date
  order by p.employee_id, p.starts_on desc
$$;--> statement-breakpoint
create function manager_user_of(p_user uuid) returns uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select m.user_id from employees e cross join lateral managers_of(array[e.id]) m
  where e.org_id = app_org_id() and e.user_id = p_user
$$;--> statement-breakpoint

-- Joins an employee record to the sign-in with the same email. The email of a sign-in was
-- proved with a code, so nobody can claim the record of somebody else.
create function link_employees() returns void
language sql security definer set search_path = pg_catalog, public as $$
  update employees e set user_id = u.id
  from users u join memberships m on m.user_id = u.id
  where e.org_id = app_org_id() and m.org_id = e.org_id and e.user_id is null
    and e.email = u.email and e.email <> ''
    and not exists (select 1 from employees other where other.org_id = e.org_id and other.user_id = u.id)
$$;--> statement-breakpoint

-- The lock of a month --------------------------------------------------------

create function attendance_lock_key(p_org uuid, p_month text) returns bigint
language sql immutable as $$ select hashtextextended('attendance|' || p_org || '|' || p_month, 0) $$;--> statement-breakpoint

create function check_attendance_open(p_org uuid, p_date date) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform pg_advisory_xact_lock_shared(attendance_lock_key(p_org, to_char(p_date, 'YYYY-MM')));
  if exists (select 1 from attendance_months where org_id = p_org and month = to_char(p_date, 'YYYY-MM')
             and reopened_at is null) then
    raise exception 'The attendance of % is closed', to_char(p_date, 'YYYY-MM') using errcode = 'KL008';
  end if;
end $$;--> statement-breakpoint

create function punch_month_open() returns trigger language plpgsql as $$
begin
  perform check_attendance_open(new.org_id, (new.at at time zone 'Asia/Kolkata')::date);
  return new;
end $$;--> statement-breakpoint
create trigger punch_month_open before insert on punches
  for each row execute function punch_month_open();--> statement-breakpoint

create function attendance_row_open() returns trigger language plpgsql as $$
begin
  perform check_attendance_open(new.org_id, new.date);
  return new;
end $$;--> statement-breakpoint
create trigger correction_month_open before insert or update on attendance_corrections
  for each row execute function attendance_row_open();--> statement-breakpoint
create trigger leave_month_open before insert or update on leave_days
  for each row execute function attendance_row_open();--> statement-breakpoint

create function attendance_month_start() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.reopened_at is not null then
    raise exception 'This month was already opened again' using errcode = 'KL005';
  end if;
  perform pg_advisory_xact_lock(attendance_lock_key(new.org_id, new.month));
  return new;
end $$;--> statement-breakpoint
create trigger attendance_month_start before insert or update on attendance_months
  for each row execute function attendance_month_start();--> statement-breakpoint

-- Something that was refused, taken back or cancelled stays so.
create function request_finished() returns trigger language plpgsql as $$
begin
  if old.status in ('stopped', 'cancelled') then
    raise exception 'A finished request cannot be changed' using errcode = 'KL005';
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger leave_request_finished before update on leave_requests
  for each row execute function request_finished();--> statement-breakpoint
create trigger correction_finished before update on attendance_corrections
  for each row execute function request_finished();--> statement-breakpoint

-- Background work ------------------------------------------------------------

create function organisations_with_employees() returns table (org_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct e.org_id from employees e
$$;--> statement-breakpoint

revoke execute on function managers_of(uuid[]), manager_user_of(uuid), link_employees(),
  check_attendance_open(uuid, date), organisations_with_employees() from public;--> statement-breakpoint
grant execute on function managers_of(uuid[]), manager_user_of(uuid), link_employees(),
  check_attendance_open(uuid, date), attendance_lock_key(uuid, text), organisations_with_employees() to keel_app;--> statement-breakpoint

-- What a new organisation starts with. All of it can be changed on screen.
create function add_people_defaults(p_org uuid) returns void language sql as $$
  insert into shifts (org_id, name, starts_at, ends_at, break_minutes, grace_minutes, full_day_minutes, half_day_minutes, off_days, is_default)
    values (p_org, 'General', 570, 1110, 60, 10, 450, 225, '[0]', true) on conflict do nothing;
  insert into leave_types (org_id, name, paid, per_year, given, carry_max) values
    (p_org, 'Casual leave', true, 24, 'yearly', 0),
    (p_org, 'Sick leave', true, 24, 'yearly', 0),
    (p_org, 'Earned leave', true, 24, 'monthly', 60),
    (p_org, 'Unpaid leave', false, 0, 'yearly', 0)
  on conflict do nothing;
  insert into holidays (org_id, date, name)
    select p_org, make_date(y, h.month, h.day), h.name
    from generate_series(extract(year from now())::int, extract(year from now())::int + 1) y,
      (values (1, 26, 'Republic Day'), (8, 15, 'Independence Day'), (10, 2, 'Gandhi Jayanti')) h (month, day, name)
  on conflict do nothing
$$;--> statement-breakpoint
grant execute on function add_people_defaults(uuid) to keel_app;--> statement-breakpoint
select add_people_defaults(id) from organisations;--> statement-breakpoint

insert into roles (org_id, name, description)
  select id, 'Employee', 'Checks in, asks for leave and sees their own details' from organisations
  on conflict do nothing;--> statement-breakpoint
insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, p.permission from roles r join (values
    ('Admin', 'attendance.manage'), ('Admin', 'attendance.close'), ('Admin', 'people.setup'),
    ('HR', 'attendance.manage'), ('HR', 'attendance.close'), ('HR', 'people.setup'), ('HR', 'data.export'),
    ('Branch manager', 'attendance.manage'),
    ('Payroll', 'attendance.manage'), ('Payroll', 'attendance.close'), ('Payroll', 'data.export')
  ) as p (role, permission) on p.role = r.name
  on conflict do nothing;
