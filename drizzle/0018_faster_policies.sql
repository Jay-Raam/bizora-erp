-- The policies asked for the organisation and the branches again for every row. Inside a
-- "(select ...)" PostgreSQL asks once for each query. What they allow stays exactly the same.
-- New policies have to be written this way. A test checks it.

create function pg_temp.ask_once(rule text) returns text language sql as $$
  select regexp_replace(regexp_replace(replace(rule,
    'ANY (app_branch_ids())', 'ANY ((SELECT app_branch_ids())::uuid[])'),
    'app_(org_id|user_id|all_branches|pay_open|files_open)\(\)', '(SELECT app_\1())', 'g'),
    'app_sees_branch\(([a-z_.]+)\)',
    '((SELECT app_all_branches()) OR \1 = ANY ((SELECT app_branch_ids())::uuid[]))', 'g')
$$;--> statement-breakpoint
do $$
declare policy record;
begin
  for policy in select tablename, policyname, qual, with_check from pg_policies
    where schemaname = 'public' and roles = '{keel_app}' loop
    execute format('alter policy %I on %I', policy.policyname, policy.tablename)
      || coalesce(' using (' || pg_temp.ask_once(policy.qual) || ')', '')
      || coalesce(' with check (' || pg_temp.ask_once(policy.with_check) || ')', '');
  end loop;
end $$;
