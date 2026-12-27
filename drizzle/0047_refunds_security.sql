alter table refunds enable row level security;--> statement-breakpoint
grant select, insert on refunds to keel_app;--> statement-breakpoint
grant update (cancelled_at) on refunds to keel_app;--> statement-breakpoint
create policy app_refunds on refunds to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));
