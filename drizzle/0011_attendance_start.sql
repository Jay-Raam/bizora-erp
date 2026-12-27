CREATE INDEX "punches_of_organisation" ON "punches" USING btree ("org_id","at");--> statement-breakpoint
-- The first month with attendance in this organisation. In earlier months the app was not in use,
-- so nobody was absent. It has to be the same for everyone, also for people who see only their
-- own check-ins, and gives away nothing but that date.
create function attendance_first_day() returns date
language sql stable security definer set search_path = pg_catalog, public as $$
  select date_trunc('month', least(
    (now() at time zone 'Asia/Kolkata')::date,
    (select (min(at) at time zone 'Asia/Kolkata')::date from punches where org_id = app_org_id()),
    (select min(date) from attendance_corrections where org_id = app_org_id() and status = 'approved')
  ))::date
$$;--> statement-breakpoint
revoke execute on function attendance_first_day() from public;--> statement-breakpoint
grant execute on function attendance_first_day() to keel_app;
