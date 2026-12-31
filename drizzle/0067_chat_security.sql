-- Who may reach which chat ------------------------------------------------
-- The people in it, and the owner for half an hour after writing down why they open it.

create function app_is_owner() returns boolean language sql stable security definer
set search_path = pg_catalog, public as $$
  select exists (select 1 from memberships m
    where m.org_id = app_org_id() and m.user_id = app_user_id() and m.is_owner)
$$;--> statement-breakpoint
create function app_my_chats() returns uuid[] language sql stable security definer
set search_path = pg_catalog, public as $$
  select coalesce(array_agg(m.chat_id), '{}') from chat_members m
  where m.org_id = app_org_id() and m.user_id = app_user_id()
$$;--> statement-breakpoint
create function app_opened_chats() returns uuid[] language sql stable security definer
set search_path = pg_catalog, public as $$
  select case when app_is_owner() then coalesce(array_agg(o.chat_id), '{}') else '{}'::uuid[] end
  from chat_openings o
  where o.org_id = app_org_id() and o.opened_by = app_user_id()
    and o.opened_at > now() - interval '30 minutes'
$$;--> statement-breakpoint
revoke execute on function app_is_owner(), app_my_chats(), app_opened_chats() from public;--> statement-breakpoint
grant execute on function app_is_owner(), app_my_chats(), app_opened_chats() to keel_app;--> statement-breakpoint

alter table chat_person_keys enable row level security;--> statement-breakpoint
grant select, insert on chat_person_keys to keel_app;--> statement-breakpoint
grant update (replaced_at) on chat_person_keys to keel_app;--> statement-breakpoint
create policy app_chat_person_keys_read on chat_person_keys for select to keel_app
  using (org_id = (select app_org_id()));--> statement-breakpoint
create policy app_chat_person_keys_add on chat_person_keys for insert to keel_app
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint
create policy app_chat_person_keys_replace on chat_person_keys for update to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

alter table chat_backups enable row level security;--> statement-breakpoint
grant select, insert, delete on chat_backups to keel_app;--> statement-breakpoint
grant update (salt, proof_hash, sealed) on chat_backups to keel_app;--> statement-breakpoint
create policy app_chat_backups on chat_backups to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()))
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

alter table chat_admin_keys enable row level security;--> statement-breakpoint
-- Everybody seals for the super admin, so everybody reads the public half.
grant select, insert on chat_admin_keys to keel_app;--> statement-breakpoint
grant update (replaced_at) on chat_admin_keys to keel_app;--> statement-breakpoint
create policy app_chat_admin_keys_read on chat_admin_keys for select to keel_app
  using (org_id = (select app_org_id()));--> statement-breakpoint
create policy app_chat_admin_keys_add on chat_admin_keys for insert to keel_app
  with check (org_id = (select app_org_id()) and (select app_is_owner()));--> statement-breakpoint
create policy app_chat_admin_keys_replace on chat_admin_keys for update to keel_app
  using (org_id = (select app_org_id()) and (select app_is_owner()));--> statement-breakpoint

alter table chats enable row level security;--> statement-breakpoint
grant select on chats to keel_app;--> statement-breakpoint
grant update (last_message_id) on chats to keel_app;--> statement-breakpoint
create policy app_chats_read on chats for select to keel_app
  using (org_id = (select app_org_id()) and (id = any ((select app_my_chats())::uuid[])
    or id = any ((select app_opened_chats())::uuid[])));--> statement-breakpoint
create policy app_chats_change on chats for update to keel_app
  using (org_id = (select app_org_id()) and id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint

alter table chat_members enable row level security;--> statement-breakpoint
grant select on chat_members to keel_app;--> statement-breakpoint
grant update (delivered_to, read_to) on chat_members to keel_app;--> statement-breakpoint
create policy app_chat_members_read on chat_members for select to keel_app
  using (org_id = (select app_org_id()) and (chat_id = any ((select app_my_chats())::uuid[])
    or chat_id = any ((select app_opened_chats())::uuid[])));--> statement-breakpoint
create policy app_chat_members_change on chat_members for update to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

alter table chat_keys enable row level security;--> statement-breakpoint
grant select, insert on chat_keys to keel_app;--> statement-breakpoint
create policy app_chat_keys_read on chat_keys for select to keel_app
  using (org_id = (select app_org_id()) and (chat_id = any ((select app_my_chats())::uuid[])
    or chat_id = any ((select app_opened_chats())::uuid[])));--> statement-breakpoint
create policy app_chat_keys_add on chat_keys for insert to keel_app
  with check (org_id = (select app_org_id()) and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint

alter table chat_key_copies enable row level security;--> statement-breakpoint
grant select, insert on chat_key_copies to keel_app;--> statement-breakpoint
create policy app_chat_key_copies on chat_key_copies to keel_app
  using (org_id = (select app_org_id()) and chat_id = any ((select app_my_chats())::uuid[]))
  with check (org_id = (select app_org_id()) and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint

alter table chat_messages enable row level security;--> statement-breakpoint
grant select, insert on chat_messages to keel_app;--> statement-breakpoint
grant update (sealed, deleted_at) on chat_messages to keel_app;--> statement-breakpoint
create policy app_chat_messages_read on chat_messages for select to keel_app
  using (org_id = (select app_org_id()) and (chat_id = any ((select app_my_chats())::uuid[])
    or chat_id = any ((select app_opened_chats())::uuid[])));--> statement-breakpoint
create policy app_chat_messages_add on chat_messages for insert to keel_app
  with check (org_id = (select app_org_id()) and sender_id = (select app_user_id())
    and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint
create policy app_chat_messages_change on chat_messages for update to keel_app
  using (org_id = (select app_org_id()) and sender_id = (select app_user_id())
    and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint

alter table chat_seen enable row level security;--> statement-breakpoint
grant select, insert on chat_seen to keel_app;--> statement-breakpoint
grant update (seen_at) on chat_seen to keel_app;--> statement-breakpoint
create policy app_chat_seen_read on chat_seen for select to keel_app
  using (org_id = (select app_org_id()));--> statement-breakpoint
create policy app_chat_seen_add on chat_seen for insert to keel_app
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint
create policy app_chat_seen_change on chat_seen for update to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

alter table chat_openings enable row level security;--> statement-breakpoint
grant select, insert on chat_openings to keel_app;--> statement-breakpoint
create policy app_chat_openings on chat_openings to keel_app
  using (org_id = (select app_org_id()) and (select app_is_owner()))
  with check (org_id = (select app_org_id()) and (select app_is_owner())
    and opened_by = (select app_user_id()));--> statement-breakpoint
create trigger chat_openings_add_only before update or delete or truncate on chat_openings
  for each statement execute function refuse_change();--> statement-breakpoint

-- Finds or starts the chat of two people who are both in the team now.
create function start_direct_chat(p_other uuid) returns uuid language plpgsql security definer
set search_path = pg_catalog, public as $$
declare me uuid := app_user_id(); org uuid := app_org_id(); both_of_us text; found_id uuid;
begin
  if me is null or org is null or p_other = me
    or (select count(*) from memberships m where m.org_id = org and m.user_id in (me, p_other)) <> 2
  then raise exception 'Not two people of this team' using errcode = 'insufficient_privilege'; end if;
  both_of_us := least(me, p_other)::text || ':' || greatest(me, p_other)::text;
  insert into chats (org_id, kind, pair) values (org, 'direct', both_of_us)
    on conflict (org_id, pair) do nothing;
  select id into found_id from chats where org_id = org and pair = both_of_us;
  insert into chat_members (org_id, chat_id, user_id) values (org, found_id, me), (org, found_id, p_other)
    on conflict do nothing;
  return found_id;
end $$;--> statement-breakpoint

-- Which chats there are, for the owner to choose from. It says nothing of what is in them.
create function chat_overview() returns table (
  id uuid, people text[], messages bigint, last_at timestamptz
) language sql stable security definer set search_path = pg_catalog, public as $$
  select c.id,
    (select array_agg(case when exists (select 1 from memberships s where s.org_id = c.org_id and s.user_id = u.id)
        then u.name else u.name || ' (left)' end order by u.name)
      from chat_members m join users u on u.id = m.user_id where m.chat_id = c.id),
    count(*), max(g.sent_at)
  from chats c join chat_messages g on g.chat_id = c.id
  where c.org_id = app_org_id() and app_is_owner()
  group by c.id order by max(g.sent_at) desc limit 500
$$;--> statement-breakpoint
revoke execute on function start_direct_chat(uuid), chat_overview() from public;--> statement-breakpoint
grant execute on function start_direct_chat(uuid), chat_overview() to keel_app;
