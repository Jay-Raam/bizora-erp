grant update (availability, available_again) on chat_profiles to keel_app;--> statement-breakpoint

-- In announcements the owner writes, and whom they chose. In a status only the person it shows.
create function app_may_write(p_chat uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, public as $$
  select coalesce((
    select case c.kind
      when 'status' then c.source = app_user_id()
      when 'channel' then c.closed_at is null and (app_is_owner() or m.is_admin)
      else true end
    from chats c join chat_members m on m.chat_id = c.id and m.user_id = app_user_id()
    where c.id = p_chat and c.org_id = app_org_id()), false)
$$;--> statement-breakpoint
create policy app_chat_messages_may_write on chat_messages as restrictive for insert to keel_app
  with check (app_may_write(chat_id));--> statement-breakpoint

-- Where each person of the team works now: a branch and a department.
create function community_places() returns table (source uuid, name text, user_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  with work as (
    select t.user_id, coalesce(p.branch_id, e.branch_id) as branch_id, p.department_id
    from memberships t
    left join employees e on e.org_id = t.org_id and e.user_id = t.user_id
    left join lateral (
      select * from employee_postings q where q.employee_id = e.id and q.starts_on <= current_date
      order by q.starts_on desc limit 1) p on true
    where t.org_id = app_org_id())
  select b.id, b.name, w.user_id from work w join branches b on b.id = w.branch_id and b.closed_at is null
  union
  -- Without an employee record it is the branch of their role.
  select b.id, b.name, w.user_id from work w
    join role_assignments r on r.org_id = app_org_id() and r.user_id = w.user_id
    join branches b on b.id = r.branch_id and b.closed_at is null
    where w.branch_id is null
  union
  select d.id, d.name, w.user_id from work w join departments d on d.id = w.department_id and d.closed_at is null
$$;--> statement-breakpoint
revoke execute on function community_places() from public;--> statement-breakpoint

create function sync_community(p_now boolean) returns boolean language plpgsql security definer
set search_path = pg_catalog, public as $$
declare org uuid := app_org_id(); channel chats; place record; place_chat uuid;
begin
  if not exists (select 1 from memberships where org_id = org and user_id = app_user_id()) then return false; end if;
  select * into channel from chats where org_id = org and kind = 'channel' and source = org;
  if not found or channel.closed_at is not null then return false; end if;
  if not p_now and channel.synced_at > now() - interval '1 minute' then return true; end if;
  -- One at a time. The others go on with what is there.
  if not pg_try_advisory_xact_lock(hashtextextended(org::text, 75)) then return true; end if;
  update chats set synced_at = now() where id = channel.id;

  insert into chat_members (org_id, chat_id, user_id) select org, channel.id, t.user_id
    from memberships t where t.org_id = org on conflict do nothing;
  delete from chat_members m where m.chat_id = channel.id
    and not exists (select 1 from memberships t where t.org_id = org and t.user_id = m.user_id);

  create temporary table if not exists places_now (source uuid, name text, user_id uuid) on commit drop;
  truncate places_now;
  insert into places_now select * from community_places();
  -- A group of one is no group.
  for place in select p.source, min(p.name) as name from places_now p group by p.source having count(*) > 1 loop
    select id into place_chat from chats where org_id = org and kind = 'place' and source = place.source;
    if not found then
      insert into chats (org_id, kind, source, name) values (org, 'place', place.source, place.name)
        returning id into place_chat;
      perform chat_note(place_chat, jsonb_build_object('kind', 'opened', 'name', place.name));
    end if;
    update chats set name = place.name where id = place_chat and name <> place.name;
    insert into chat_members (org_id, chat_id, user_id)
      select org, place_chat, p.user_id from places_now p where p.source = place.source on conflict do nothing;
  end loop;
  -- Whoever moved elsewhere, and groups whose branch or department is gone.
  delete from chat_members m using chats c
    where c.id = m.chat_id and c.org_id = org and c.kind = 'place'
      and not exists (select 1 from places_now p where p.source = c.source and p.user_id = m.user_id);
  return true;
end $$;--> statement-breakpoint

create function switch_community(p_on boolean) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
declare org uuid := app_org_id(); channel uuid;
begin
  if not app_is_owner() then raise exception 'Only the owner' using errcode = 'insufficient_privilege'; end if;
  select id into channel from chats where org_id = org and kind = 'channel' and source = org for update;
  if p_on and channel is null then
    insert into chats (org_id, kind, source, name) values (org, 'channel', org, 'Announcements') returning id into channel;
    perform chat_note(channel, jsonb_build_object('kind', 'opened', 'name', 'Announcements'));
  end if;
  update chats set closed_at = case when p_on then null else now() end, synced_at = null where id = channel;
  -- Without members nobody finds them. What was written stays for the super admin.
  if not p_on then
    delete from chat_members m using chats c
      where c.id = m.chat_id and c.org_id = org and c.kind in ('channel', 'place');
  end if;
end $$;--> statement-breakpoint

create function my_status_chat() returns uuid language plpgsql security definer
set search_path = pg_catalog, public as $$
declare org uuid := app_org_id(); me uuid := app_user_id(); mine uuid;
begin
  if not exists (select 1 from memberships where org_id = org and user_id = me)
  then raise exception 'Not in this team' using errcode = 'insufficient_privilege'; end if;
  insert into chats (org_id, kind, source, name)
    select org, 'status', me, 'Status of ' || u.name from users u where u.id = me
    on conflict (org_id, kind, source) do nothing;
  select id into mine from chats where org_id = org and kind = 'status' and source = me;
  insert into chat_members (org_id, chat_id, user_id) select org, mine, t.user_id
    from memberships t where t.org_id = org on conflict do nothing;
  return mine;
end $$;--> statement-breakpoint

-- For the background process.
create function erase_old_statuses() returns void language sql security definer
set search_path = pg_catalog, public as $$
  with old as (
    update chat_messages g set sealed = null, deleted_at = now() from chats c
    where c.id = g.chat_id and c.kind = 'status' and g.deleted_at is null and g.note is null
      and g.sent_at < now() - interval '24 hours'
    returning g.id)
  delete from chat_reactions r using old where r.message_id = old.id
$$;--> statement-breakpoint

-- An admin of a group as before. Of the announcements it is the owner.
create or replace function is_chat_admin(p_chat uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, public as $$
  select coalesce((
    select case when c.kind = 'channel' then app_is_owner()
      else m.user_id = app_user_id() or (m.is_admin and exists (
        select 1 from chat_members me where me.chat_id = p_chat and me.user_id = app_user_id() and me.is_admin)) end
    from chat_members m
    join chats c on c.id = m.chat_id and c.kind in ('group', 'channel') and c.org_id = app_org_id()
    join memberships t on t.org_id = m.org_id and t.user_id = m.user_id
    where m.chat_id = p_chat
    order by m.is_admin desc, m.joined_at, m.user_id limit 1), false)
$$;--> statement-breakpoint
create or replace function add_to_group(p_chat uuid, p_people uuid[]) returns void language plpgsql
security definer set search_path = pg_catalog, public as $$
declare one uuid;
begin
  if not is_chat_admin(p_chat) or not exists (select 1 from chats where id = p_chat and kind = 'group')
  then raise exception 'Not an admin of this group' using errcode = 'insufficient_privilege'; end if;
  foreach one in array put_in_group(p_chat, p_people) loop
    perform chat_note(p_chat, jsonb_build_object('kind', 'added', 'person', one));
  end loop;
end $$;--> statement-breakpoint

-- As before, without statuses, and with words of their own for announcements.
create or replace function queue_chat_notices(p_message uuid) returns void language sql security definer
set search_path = pg_catalog, public as $$
  insert into push_notices (org_id, user_id, tag, title, body, path, badge)
  select g.org_id, m.user_id, c.id::text,
    case when c.kind = 'direct' then w.name else c.name end,
    case when n.here > 1 then n.here || case when c.kind = 'channel' then ' new announcements' else ' new messages' end
      when c.kind = 'channel' then 'New announcement'
      when c.kind = 'direct' then 'New message' else w.name || ' sent a message' end,
    '/o/' || o.slug || '/b/all/chat?'
      || case when c.kind = 'direct' then 'with=' || w.id else 'group=' || c.id end,
    n.everywhere
  from chat_messages g
  join chats c on c.id = g.chat_id and c.kind <> 'status'
  join organisations o on o.id = g.org_id and o.closed_at is null
  join users w on w.id = g.sender_id
  join chat_members m on m.chat_id = c.id and m.user_id <> g.sender_id and not m.muted
  join memberships t on t.org_id = m.org_id and t.user_id = m.user_id
  cross join lateral (
    select count(*) filter (where u.chat_id = c.id)::int as here, count(*)::int as everywhere
    from chat_members mine
    join chats k on k.id = mine.chat_id and k.kind <> 'status'
    join chat_messages u on u.chat_id = mine.chat_id
    where mine.org_id = m.org_id and mine.user_id = m.user_id and not mine.muted
      and u.sender_id <> m.user_id and u.deleted_at is null and u.note is null
      and u.sent_at >= mine.joined_at and (mine.read_to is null or u.id > mine.read_to)) n
  where g.id = p_message and g.org_id = app_org_id() and g.sender_id = app_user_id()
    and exists (select 1 from push_devices d where d.user_id = m.user_id)
$$;--> statement-breakpoint
revoke execute on function app_may_write(uuid), sync_community(boolean), switch_community(boolean),
  my_status_chat(), erase_old_statuses() from public;--> statement-breakpoint
grant execute on function app_may_write(uuid), sync_community(boolean), switch_community(boolean),
  my_status_chat(), erase_old_statuses() to keel_app;
