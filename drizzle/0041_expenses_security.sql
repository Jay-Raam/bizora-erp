-- Expenses belong to a branch.
alter table expenses enable row level security;--> statement-breakpoint
grant select, insert on expenses to keel_app;--> statement-breakpoint
grant update (status, paid_from_id, paid_on, entry_id) on expenses to keel_app;--> statement-breakpoint
create policy app_expenses on expenses to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint

-- Whoever could pay vendors can record and pay expenses, and whoever approved those approves these.
insert into role_permissions (org_id, role_id, permission)
  select p.org_id, p.role_id, n.name from role_permissions p join (values
    ('payment.view', 'expense.view'),
    ('payment.add', 'expense.view'),
    ('payment.add', 'expense.add'),
    ('payment.add', 'expense.edit'),
    ('payment.delete', 'expense.delete'),
    ('payment.approve', 'expense.approve')
  ) as n(had, name) on n.had = p.permission
on conflict do nothing;
