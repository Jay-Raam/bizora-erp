-- Each person reaches only their own devices, keys and PIN. Nothing here is ever changed
-- besides what is named, and nobody can bring a device back that was removed.
alter table chat_devices enable row level security;--> statement-breakpoint
grant select, insert on chat_devices to keel_app;--> statement-breakpoint
grant update (seen_at, removed_at) on chat_devices to keel_app;--> statement-breakpoint
create policy app_chat_devices_read on chat_devices for select to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint
create policy app_chat_devices_add on chat_devices for insert to keel_app
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()) and removed_at is null);--> statement-breakpoint
create policy app_chat_devices_change on chat_devices for update to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()) and removed_at is null)
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

alter table chat_device_keys enable row level security;--> statement-breakpoint
grant select, insert on chat_device_keys to keel_app;--> statement-breakpoint
create policy app_chat_device_keys on chat_device_keys to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()))
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

alter table chat_pins enable row level security;--> statement-breakpoint
grant select, insert, delete on chat_pins to keel_app;--> statement-breakpoint
grant update (locks_all) on chat_pins to keel_app;--> statement-breakpoint
create policy app_chat_pins on chat_pins to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()))
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

grant update (locked) on chat_members to keel_app;--> statement-breakpoint

-- The key of the super admin is sealed for the keys of the owner who made it.
drop policy app_chat_admin_keys_add on chat_admin_keys;--> statement-breakpoint
create policy app_chat_admin_keys_add on chat_admin_keys for insert to keel_app
  with check (org_id = (select app_org_id()) and (select app_is_owner()) and made_by = (select app_user_id())
    and exists (select 1 from chat_person_keys k where k.id = owner_keys_id
      and k.org_id = chat_admin_keys.org_id and k.user_id = (select app_user_id())));
