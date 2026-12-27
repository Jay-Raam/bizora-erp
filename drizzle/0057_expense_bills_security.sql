alter table expense_bills enable row level security;--> statement-breakpoint
grant select, insert on expense_bills to keel_app;--> statement-breakpoint
grant update (name, type, bytes, sealed, added_by) on expense_bills to keel_app;--> statement-breakpoint
create policy app_expense_bills on expense_bills to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));
