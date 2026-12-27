-- Papers of employees. Like salaries they have three walls: the service checks the right, it then
-- opens "app.files" for its own transaction, and these policies show nothing without that. The
-- contents are also encrypted with a key that is not in the database.

create function app_files_open() returns boolean language sql stable
  as $$ select coalesce(current_setting('app.files', true), '') = 'on' $$;--> statement-breakpoint
grant execute on function app_files_open() to keel_app;--> statement-breakpoint

alter table employee_files enable row level security;--> statement-breakpoint
alter table employee_file_contents enable row level security;--> statement-breakpoint
grant select, insert, delete on employee_files to keel_app;--> statement-breakpoint
grant select, insert on employee_file_contents to keel_app;--> statement-breakpoint

create policy app_employee_files on employee_files to keel_app
  using (org_id = app_org_id() and app_files_open() and exists (select 1 from employees e where e.id = employee_id))
  with check (org_id = app_org_id() and app_files_open() and exists (select 1 from employees e where e.id = employee_id));--> statement-breakpoint
-- The person may read what HR shares with them.
create policy app_employee_files_own on employee_files for select to keel_app
  using (org_id = app_org_id() and is_shared and is_me(employee_id));--> statement-breakpoint
-- Whoever sees the record sees the contents.
create policy app_employee_file_contents on employee_file_contents for select to keel_app
  using (org_id = app_org_id() and exists (select 1 from employee_files f where f.id = file_id));--> statement-breakpoint
create policy app_employee_file_contents_add on employee_file_contents for insert to keel_app
  with check (org_id = app_org_id() and app_files_open() and exists (select 1 from employee_files f where f.id = file_id));--> statement-breakpoint

-- Encrypted contents cannot be made smaller, so PostgreSQL need not try.
alter table employee_file_contents alter column sealed set storage external;--> statement-breakpoint

insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, 'employee.files' from roles r where r.name in ('Admin', 'HR')
  on conflict do nothing;
