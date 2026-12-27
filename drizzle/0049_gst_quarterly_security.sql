alter table gst_quarterly enable row level security;--> statement-breakpoint
grant select, insert, delete on gst_quarterly to keel_app;--> statement-breakpoint
create policy app_gst_quarterly on gst_quarterly to keel_app
  using (org_id = (select app_org_id())) with check (org_id = (select app_org_id()));
