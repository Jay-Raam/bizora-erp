alter table budgets enable row level security;--> statement-breakpoint
grant select, insert on budgets to keel_app;--> statement-breakpoint
grant update (amount) on budgets to keel_app;--> statement-breakpoint
create policy app_budgets on budgets to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint

insert into role_permissions (org_id, role_id, permission)
  select p.org_id, p.role_id, n.name from role_permissions p join (values
    ('account.view', 'budget.view'),
    ('account.edit', 'budget.view'),
    ('account.edit', 'budget.edit')
  ) as n(had, name) on n.had = p.permission
on conflict do nothing;
