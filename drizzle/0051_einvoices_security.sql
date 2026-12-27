alter table einvoices enable row level security;--> statement-breakpoint
grant select, insert on einvoices to keel_app;--> statement-breakpoint
grant update (irn, ack_number, ack_date, signed_qr, eway_bill) on einvoices to keel_app;--> statement-breakpoint
create policy app_einvoices on einvoices to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));
