alter table chat_meetings enable row level security;--> statement-breakpoint
-- Changed only by the functions below.
grant select on chat_meetings to keel_app;--> statement-breakpoint
create policy app_chat_meetings_read on chat_meetings for select to keel_app
  using (org_id = (select app_org_id()) and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint

-- In Indian time, as everywhere in the app.
create function meeting_time(p_at timestamptz) returns text language sql immutable as $$
  select to_char(p_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI am')
$$;--> statement-breakpoint

-- Tells everybody in the meeting besides the person who changed it. Without that person: everybody.
create function tell_meeting(p_chat uuid, p_body text, p_tag text) returns void language sql
security definer set search_path = pg_catalog, public as $$
  insert into push_notices (org_id, user_id, tag, title, body, path, badge)
  select c.org_id, m.user_id, p_tag || c.id, c.name, p_body, '/o/' || o.slug || '/b/all/chat?group=' || c.id, 1
  from chats c
  join organisations o on o.id = c.org_id and o.closed_at is null
  join chat_members m on m.chat_id = c.id and m.user_id is distinct from app_user_id() and not m.muted
  join memberships t on t.org_id = c.org_id and t.user_id = m.user_id
  where c.id = p_chat and c.kind = 'meeting'
    and exists (select 1 from push_devices d where d.user_id = m.user_id)
$$;--> statement-breakpoint
revoke execute on function tell_meeting(uuid, text, text) from public;--> statement-breakpoint

create function plan_meeting(p_title text, p_starts timestamptz, p_minutes integer, p_open boolean, p_people uuid[])
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare new_id uuid;
begin
  if not exists (select 1 from memberships m where m.org_id = app_org_id() and m.user_id = app_user_id())
  then raise exception 'Not in this team' using errcode = 'insufficient_privilege'; end if;
  insert into chats (org_id, kind, name) values (app_org_id(), 'meeting', p_title) returning id into new_id;
  perform put_in_group(new_id, p_people || app_user_id());
  update chat_members set is_admin = true where chat_id = new_id and user_id = app_user_id();
  insert into chat_meetings (chat_id, org_id, starts_at, minutes, is_open, reminded_at)
    -- One that begins right away needs no reminder beside the invitation.
    values (new_id, app_org_id(), p_starts, p_minutes, p_open,
      case when p_starts < now() + interval '15 minutes' then now() end);
  perform chat_note(new_id, jsonb_build_object('kind', 'planned', 'name', p_title, 'at', p_starts));
  perform tell_meeting(new_id, (select u.name from users u where u.id = app_user_id())
    || ' invites you, ' || meeting_time(p_starts), '');
  return new_id;
end $$;--> statement-breakpoint

create function change_meeting(p_chat uuid, p_title text, p_starts timestamptz, p_minutes integer, p_open boolean)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare before chat_meetings;
begin
  select * into before from chat_meetings where chat_id = p_chat and org_id = app_org_id() for update;
  if not found or before.cancelled_at is not null or not is_chat_admin(p_chat)
  then raise exception 'Not an admin of this meeting' using errcode = 'insufficient_privilege'; end if;
  perform rename_group(p_chat, p_title);
  update chat_meetings set starts_at = p_starts, minutes = p_minutes, is_open = p_open where chat_id = p_chat;
  if before.starts_at <> p_starts then
    update chat_meetings set reminded_at = case when p_starts < now() + interval '15 minutes' then now() end
      where chat_id = p_chat;
    perform chat_note(p_chat, jsonb_build_object('kind', 'moved', 'at', p_starts));
    perform tell_meeting(p_chat, 'Moved to ' || meeting_time(p_starts), '');
  end if;
end $$;--> statement-breakpoint

create function cancel_meeting(p_chat uuid) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if not is_chat_admin(p_chat) then raise exception 'Not an admin of this meeting' using errcode = 'insufficient_privilege'; end if;
  update chat_meetings set cancelled_at = now()
    where chat_id = p_chat and org_id = app_org_id() and cancelled_at is null;
  if found then
    perform chat_note(p_chat, jsonb_build_object('kind', 'cancelled'));
    perform tell_meeting(p_chat, 'Cancelled', '');
  end if;
end $$;--> statement-breakpoint

-- For somebody of the company with the link. Nothing for a closed, old or cancelled one.
create function open_meeting(p_chat uuid) returns table (title text, starts_at timestamptz, minutes integer, host text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select c.name, g.starts_at, g.minutes, coalesce((
      select u.name from chat_members m join users u on u.id = m.user_id
      where m.chat_id = c.id and m.is_admin order by m.joined_at limit 1), '')
  from chat_meetings g join chats c on c.id = g.chat_id
  where g.chat_id = p_chat and g.org_id = app_org_id() and g.is_open and g.cancelled_at is null
    and g.starts_at + make_interval(mins => g.minutes) > now() - interval '12 hours'
    and exists (select 1 from memberships t where t.org_id = app_org_id() and t.user_id = app_user_id())
$$;--> statement-breakpoint
create function join_meeting(p_chat uuid) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
declare added uuid[];
begin
  if not exists (select 1 from open_meeting(p_chat))
  then raise exception 'No open meeting' using errcode = 'insufficient_privilege'; end if;
  added := put_in_group(p_chat, array[app_user_id()]);
  if array_length(added, 1) = 1 then
    perform chat_note(p_chat, jsonb_build_object('kind', 'joined', 'person', app_user_id()));
  end if;
end $$;--> statement-breakpoint

-- For the background process: queues the reminders of now, and lists the alarms to be set.
create function meetings_due() returns table (chat_id uuid, wake_at timestamptz) language plpgsql
security definer set search_path = pg_catalog, public as $$
declare one record;
begin
  for one in
    update chat_meetings g set reminded_at = now()
    where g.reminded_at is null and g.cancelled_at is null
      -- The clock may ring a moment early.
      and g.starts_at between now() - interval '5 minutes' and now() + interval '630 seconds'
    returning g.chat_id, g.starts_at
  loop
    perform tell_meeting(one.chat_id, 'Starts at ' || to_char(one.starts_at at time zone 'Asia/Kolkata', 'FMHH12:MI am'), 'meeting-');
  end loop;
  return query select g.chat_id, g.starts_at - interval '10 minutes' from chat_meetings g
    where g.reminded_at is null and g.cancelled_at is null and g.starts_at > now() + interval '10 minutes'
      and g.woken_for is distinct from g.starts_at - interval '10 minutes'
    order by g.starts_at limit 20;
end $$;--> statement-breakpoint
create function meeting_has_alarm(p_chat uuid, p_at timestamptz) returns void language sql
security definer set search_path = pg_catalog, public as $$
  update chat_meetings set woken_for = p_at where chat_id = p_chat and starts_at - interval '10 minutes' = p_at
$$;--> statement-breakpoint

create or replace function is_chat_admin(p_chat uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, public as $$
  select coalesce((
    select case when c.kind = 'channel' then app_is_owner()
      else m.user_id = app_user_id() or (m.is_admin and exists (
        select 1 from chat_members me where me.chat_id = p_chat and me.user_id = app_user_id() and me.is_admin)) end
    from chat_members m
    join chats c on c.id = m.chat_id and c.kind in ('group', 'channel', 'meeting') and c.org_id = app_org_id()
    join memberships t on t.org_id = m.org_id and t.user_id = m.user_id
    where m.chat_id = p_chat
    order by m.is_admin desc, m.joined_at, m.user_id limit 1), false)
$$;--> statement-breakpoint

create or replace function add_to_group(p_chat uuid, p_people uuid[]) returns void language plpgsql
security definer set search_path = pg_catalog, public as $$
declare one uuid;
begin
  if not is_chat_admin(p_chat) or not exists (select 1 from chats where id = p_chat and kind in ('group', 'meeting'))
  then raise exception 'Not an admin of this group' using errcode = 'insufficient_privilege'; end if;
  foreach one in array put_in_group(p_chat, p_people) loop
    perform chat_note(p_chat, jsonb_build_object('kind', 'added', 'person', one));
  end loop;
end $$;--> statement-breakpoint

create or replace function take_from_group(p_chat uuid, p_person uuid) returns void language plpgsql
security definer set search_path = pg_catalog, public as $$
declare leaves boolean := p_person = app_user_id();
begin
  if not exists (select 1 from chat_members m join chats c on c.id = m.chat_id and c.kind in ('group', 'meeting')
      where m.org_id = app_org_id() and m.chat_id = p_chat and m.user_id = app_user_id())
    or not (leaves or is_chat_admin(p_chat))
  then raise exception 'Not an admin of this group' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from chat_members where chat_id = p_chat and user_id = p_person) then return; end if;
  perform chat_note(p_chat, jsonb_build_object('kind', case when leaves then 'left' else 'removed' end, 'person', p_person));
  delete from chat_members where chat_id = p_chat and user_id = p_person;
end $$;--> statement-breakpoint

create or replace function queue_room_notice(p_room uuid) returns void language sql security definer
set search_path = pg_catalog, public as $$
  insert into push_notices (org_id, user_id, tag, title, body, path, badge)
  select r.org_id, m.user_id, 'call-' || c.id,
    case when c.kind = 'direct' then w.name else c.name end,
    case when c.kind = 'direct' then 'Started a call' when c.kind = 'meeting' then 'The meeting has started' else w.name || ' started a call' end,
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
revoke execute on function plan_meeting(text, timestamptz, integer, boolean, uuid[]),
  change_meeting(uuid, text, timestamptz, integer, boolean), cancel_meeting(uuid), open_meeting(uuid),
  join_meeting(uuid), meetings_due(), meeting_has_alarm(uuid, timestamptz) from public;--> statement-breakpoint
grant execute on function plan_meeting(text, timestamptz, integer, boolean, uuid[]),
  change_meeting(uuid, text, timestamptz, integer, boolean), cancel_meeting(uuid), open_meeting(uuid),
  join_meeting(uuid), meetings_due(), meeting_has_alarm(uuid, timestamptz) to keel_app;
