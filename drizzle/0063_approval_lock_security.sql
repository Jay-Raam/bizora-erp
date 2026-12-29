grant update (locked_at) on approval_requests to keel_app;--> statement-breakpoint

-- Time limits are kept in minutes, and were in hours.
create function minutes_of_steps(p_steps jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(
    case when s.step #> '{timeLimit,hours}' is null then s.step
    else jsonb_set(s.step, '{timeLimit}', (s.step -> 'timeLimit') - 'hours'
      || jsonb_build_object('minutes', (s.step #>> '{timeLimit,hours}')::numeric * 60)) end
    order by s.place), '[]')
  from jsonb_array_elements(p_steps) with ordinality s (step, place)
$$;--> statement-breakpoint
update approval_rules set steps = minutes_of_steps(steps);--> statement-breakpoint
update approval_requests set steps = minutes_of_steps(steps);--> statement-breakpoint
drop function minutes_of_steps(jsonb);--> statement-breakpoint

-- Somebody may not see their own employee record, but a rule may ask for their department.
create function department_of_user(p_user uuid) returns uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select p.department_id from employees e
  join employee_postings p on p.org_id = e.org_id and p.employee_id = e.id
  where e.org_id = app_org_id() and e.user_id = p_user
    and p.starts_on <= (now() at time zone 'Asia/Kolkata')::date
  order by p.starts_on desc limit 1
$$;--> statement-breakpoint
revoke execute on function department_of_user(uuid) from public;--> statement-breakpoint
grant execute on function department_of_user(uuid) to keel_app;--> statement-breakpoint

-- A locked request waits for a person, so the background process leaves it alone.
create or replace function approvals_needing_attention() returns table (org_id uuid, request_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select r.org_id, r.id from approval_requests r
  where r.status = 'waiting' and r.locked_at is null and (
    r.due_at <= now() or r.remind_at <= now()
    -- Everyone who was asked has left the organisation.
    or not exists (
      select 1 from approval_tasks t join memberships m on m.org_id = t.org_id and m.user_id = t.user_id
      where t.request_id = r.id and t.step = r.current_step and t.decision is null)
  )
  order by r.due_at nulls last limit 100
$$;
