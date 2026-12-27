-- Logos may be seen by everybody in the company. The signature has a second wall: a service opens
-- "app.signature" for its own transaction after it checked the right, and without that nobody
-- sees it. The contents are encrypted with a key that is not in the database.

create function app_signature_open() returns boolean language sql stable
  as $$ select coalesce(current_setting('app.signature', true), '') = 'on' $$;--> statement-breakpoint
grant execute on function app_signature_open() to keel_app;--> statement-breakpoint

alter table organisation_images enable row level security;--> statement-breakpoint
alter table document_settings enable row level security;--> statement-breakpoint
grant select, insert, update, delete on organisation_images to keel_app;--> statement-breakpoint
grant select, insert, update on document_settings to keel_app;--> statement-breakpoint

create policy app_organisation_images on organisation_images to keel_app
  using (org_id = (select app_org_id()) and (kind <> 'signature' or (select app_signature_open())))
  with check (org_id = (select app_org_id()) and (kind <> 'signature' or (select app_signature_open())));--> statement-breakpoint
create policy app_document_settings on document_settings to keel_app
  using (org_id = (select app_org_id())) with check (org_id = (select app_org_id()));--> statement-breakpoint

alter table organisation_images alter column sealed set storage external;--> statement-breakpoint

insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, 'document.sign' from roles r where r.name = 'Admin'
  on conflict do nothing;
--> statement-breakpoint

-- Before a company is chosen, people see the logos of their own companies in the list.
create policy app_organisation_images_mine on organisation_images for select to keel_app
  using ((select app_org_id()) is null and kind = 'logo'
    and exists (select 1 from memberships m where m.org_id = organisation_images.org_id));
