grant update (price_list_id) on contacts to keel_app;--> statement-breakpoint

-- Everybody in the organisation who writes an invoice needs the rates. Who may change them is for
-- the service: the right to change items, in all branches.
alter table price_lists enable row level security;--> statement-breakpoint
grant select, insert on price_lists to keel_app;--> statement-breakpoint
grant update (name, change, closed_at) on price_lists to keel_app;--> statement-breakpoint
create policy app_price_lists on price_lists to keel_app
  using (org_id = (select app_org_id()))
  with check (org_id = (select app_org_id()));--> statement-breakpoint

alter table price_list_rates enable row level security;--> statement-breakpoint
grant select, insert, delete on price_list_rates to keel_app;--> statement-breakpoint
grant update (rate) on price_list_rates to keel_app;--> statement-breakpoint
create policy app_price_list_rates on price_list_rates to keel_app
  using (org_id = (select app_org_id()))
  with check (org_id = (select app_org_id()));
