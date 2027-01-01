alter table chat_rooms enable row level security;--> statement-breakpoint
grant select, insert on chat_rooms to keel_app;--> statement-breakpoint
create policy app_chat_rooms_read on chat_rooms for select to keel_app
  using (org_id = (select app_org_id()) and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint
create policy app_chat_rooms_add on chat_rooms for insert to keel_app
  with check (org_id = (select app_org_id()) and started_by = (select app_user_id())
    and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint

-- Tells the people of the chat that a call began. Only for the person who began it.
create function queue_room_notice(p_room uuid) returns void language sql security definer
set search_path = pg_catalog, public as $$
  insert into push_notices (org_id, user_id, tag, title, body, path, badge)
  select r.org_id, m.user_id, 'call-' || c.id,
    case when c.kind = 'direct' then w.name else c.name end,
    case when c.kind = 'direct' then 'Started a call' else w.name || ' started a call' end,
    '/o/' || o.slug || '/b/all/chat?'
      || case when c.kind = 'direct' then 'with=' || w.id else 'group=' || c.id end, 1
  from chat_rooms r
  join chats c on c.id = r.chat_id
  join organisations o on o.id = r.org_id and o.closed_at is null
  join users w on w.id = r.started_by
  join chat_members m on m.chat_id = c.id and m.user_id <> w.id and not m.muted
  join memberships t on t.org_id = r.org_id and t.user_id = m.user_id
  where r.id = p_room and r.org_id = app_org_id() and r.started_by = app_user_id()
    and r.started_at > now() - interval '2 minutes'
    and exists (select 1 from push_devices d where d.user_id = m.user_id)
$$;--> statement-breakpoint
revoke execute on function queue_room_notice(uuid) from public;--> statement-breakpoint
grant execute on function queue_room_notice(uuid) to keel_app;
