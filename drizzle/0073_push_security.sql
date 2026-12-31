-- The app itself reaches neither table, only through these functions.
alter table push_devices enable row level security;--> statement-breakpoint
alter table push_notices enable row level security;--> statement-breakpoint

create function knows_push_device(p_endpoint text) returns boolean language sql stable
security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from push_devices where endpoint = p_endpoint and user_id = app_user_id())
$$;--> statement-breakpoint

-- One browser belongs to one person: whoever signed in last and asked for notifications.
create function save_push_device(p_session uuid, p_endpoint text, p_public_key text, p_secret text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if not exists (select 1 from sessions s
      where s.id = p_session and s.user_id = app_user_id() and s.revoked_at is null)
  then raise exception 'Not signed in' using errcode = 'insufficient_privilege'; end if;
  delete from push_devices where endpoint = p_endpoint;
  insert into push_devices (user_id, session_id, endpoint, public_key, secret)
    values (app_user_id(), p_session, p_endpoint, p_public_key, p_secret);
  -- Ten browsers are plenty. The oldest ones go.
  delete from push_devices where user_id = app_user_id() and id not in (
    select d.id from push_devices d where d.user_id = app_user_id() order by d.saved_at desc limit 10);
end $$;--> statement-breakpoint

-- By the person themselves, or by the background process when a browser is gone.
create function drop_push_device(p_endpoint text) returns void language sql security definer
set search_path = pg_catalog, public as $$
  delete from push_devices where endpoint = p_endpoint
    and (user_id = app_user_id() or app_user_id() is null)
$$;--> statement-breakpoint

-- For everybody in the chat now, besides who wrote it and who muted it.
create function queue_chat_notices(p_message uuid) returns void language sql security definer
set search_path = pg_catalog, public as $$
  insert into push_notices (org_id, user_id, tag, title, body, path, badge)
  select g.org_id, m.user_id, c.id::text,
    case when c.kind = 'group' then c.name else w.name end,
    case when n.here > 1 then n.here || ' new messages'
      when c.kind = 'group' then w.name || ' sent a message' else 'New message' end,
    '/o/' || o.slug || '/b/all/chat?'
      || case when c.kind = 'group' then 'group=' || c.id else 'with=' || w.id end,
    n.everywhere
  from chat_messages g
  join chats c on c.id = g.chat_id
  join organisations o on o.id = g.org_id and o.closed_at is null
  join users w on w.id = g.sender_id
  join chat_members m on m.chat_id = c.id and m.user_id <> g.sender_id and not m.muted
  join memberships t on t.org_id = m.org_id and t.user_id = m.user_id
  cross join lateral (
    select count(*) filter (where u.chat_id = c.id)::int as here, count(*)::int as everywhere
    from chat_members mine join chat_messages u on u.chat_id = mine.chat_id
    where mine.org_id = m.org_id and mine.user_id = m.user_id and not mine.muted
      and u.sender_id <> m.user_id and u.deleted_at is null and u.note is null
      and u.sent_at >= mine.joined_at and (mine.read_to is null or u.id > mine.read_to)) n
  where g.id = p_message and g.org_id = app_org_id() and g.sender_id = app_user_id()
    and exists (select 1 from push_devices d where d.user_id = m.user_id)
$$;--> statement-breakpoint

-- Takes them out while handing them over, so that two processes never send the same one.
create function take_push_notices() returns table (
  title text, body text, path text, tag text, badge integer, endpoint text, public_key text, secret text
) language sql security definer set search_path = pg_catalog, public as $$
  with taken as (
    delete from push_notices where id in (
      select w.id from push_notices w order by w.id limit 50 for update skip locked)
    returning *)
  select t.title, t.body, t.path, t.tag, t.badge, d.endpoint, d.public_key, d.secret
  from taken t join push_devices d on d.user_id = t.user_id
  left join sessions s on s.id = d.session_id
  -- A session that ran out is fine: the app is closed then. One that was ended is not.
  where t.created_at > now() - interval '1 hour' and s.revoked_at is null
    and d.saved_at > now() - interval '60 days'
$$;--> statement-breakpoint
revoke execute on function knows_push_device(text), save_push_device(uuid, text, text, text),
  drop_push_device(text), queue_chat_notices(uuid), take_push_notices() from public;--> statement-breakpoint
grant execute on function knows_push_device(text), save_push_device(uuid, text, text, text),
  drop_push_device(text), queue_chat_notices(uuid), take_push_notices() to keel_app;
