-- Rings the other person of a direct chat on devices where the app is closed.
create function queue_call_notice(p_chat uuid, p_video boolean) returns void language sql security definer
set search_path = pg_catalog, public as $$
  insert into push_notices (org_id, user_id, tag, title, body, path, badge)
  select c.org_id, m.user_id, 'call-' || c.id, w.name,
    case when p_video then 'Incoming video call' else 'Incoming voice call' end,
    '/o/' || o.slug || '/b/all/chat?with=' || w.id, 1
  from chats c
  join organisations o on o.id = c.org_id and o.closed_at is null
  join chat_members mine on mine.chat_id = c.id and mine.user_id = app_user_id()
  join users w on w.id = mine.user_id
  -- A muted chat stays quiet, also for calls.
  join chat_members m on m.chat_id = c.id and m.user_id <> w.id and not m.muted
  join memberships t on t.org_id = c.org_id and t.user_id = m.user_id
  where c.id = p_chat and c.org_id = app_org_id() and c.kind = 'direct'
    and exists (select 1 from push_devices d where d.user_id = m.user_id)
$$;--> statement-breakpoint
revoke execute on function queue_call_notice(uuid, boolean) from public;--> statement-breakpoint
grant execute on function queue_call_notice(uuid, boolean) to keel_app;
