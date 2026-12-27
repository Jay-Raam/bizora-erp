grant update (profile, division_types, closed_at) on organisations to keel_app;--> statement-breakpoint
grant update (phone, contact) on branches to keel_app;--> statement-breakpoint

alter table places enable row level security;--> statement-breakpoint
grant select, insert, update on places to keel_app;--> statement-breakpoint
create policy app_places on places to keel_app
  using (org_id = (select app_org_id())) with check (org_id = (select app_org_id()));--> statement-breakpoint

-- Whoever may change the details of the organisation could always read them.
insert into role_permissions (org_id, role_id, permission)
  select org_id, role_id, 'organisation.view' from role_permissions where permission = 'organisation.edit'
  on conflict do nothing;
