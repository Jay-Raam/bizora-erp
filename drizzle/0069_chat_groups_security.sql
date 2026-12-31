grant update (version, sender_keys_id, edited_at) on chat_messages to keel_app;--> statement-breakpoint
grant update (pinned_at, muted) on chat_members to keel_app;--> statement-breakpoint
-- A page can never write a note itself. Only the functions below do.
create policy app_chat_messages_no_note on chat_messages as restrictive for insert to keel_app
  with check (note is null);--> statement-breakpoint

alter table chat_reactions enable row level security;--> statement-breakpoint
grant select, insert, delete on chat_reactions to keel_app;--> statement-breakpoint
grant update (keys_id, version, sealed) on chat_reactions to keel_app;--> statement-breakpoint
create policy app_chat_reactions_read on chat_reactions for select to keel_app
  using (org_id = (select app_org_id()) and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint
create policy app_chat_reactions_add on chat_reactions for insert to keel_app
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id())
    and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint
create policy app_chat_reactions_change on chat_reactions for update to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id())
    and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint
create policy app_chat_reactions_remove on chat_reactions for delete to keel_app
  -- Their own, and all of a message that they delete.
  using (org_id = (select app_org_id()) and (user_id = (select app_user_id())
    or message_id in (select g.id from chat_messages g where g.sender_id = (select app_user_id()))));--> statement-breakpoint

alter table chat_profiles enable row level security;--> statement-breakpoint
grant select, insert on chat_profiles to keel_app;--> statement-breakpoint
grant update (about, photo, photo_version) on chat_profiles to keel_app;--> statement-breakpoint
create policy app_chat_profiles_read on chat_profiles for select to keel_app
  using (org_id = (select app_org_id()));--> statement-breakpoint
create policy app_chat_profiles_add on chat_profiles for insert to keel_app
  with check (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint
create policy app_chat_profiles_change on chat_profiles for update to keel_app
  using (org_id = (select app_org_id()) and user_id = (select app_user_id()));--> statement-breakpoint

-- Job, department and branch of the people in the team. Nothing else of an employee is shown.
create function chat_directory() returns table (user_id uuid, job text, department text, branch text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select e.user_id, coalesce(p.job_title, ''), coalesce(d.name, ''), coalesce(b.name, '')
  from employees e
  join memberships m on m.org_id = e.org_id and m.user_id = e.user_id
  left join lateral (
    select * from employee_postings q where q.employee_id = e.id and q.starts_on <= current_date
    order by q.starts_on desc limit 1) p on true
  left join departments d on d.id = p.department_id
  left join branches b on b.id = coalesce(p.branch_id, e.branch_id)
  where e.org_id = app_org_id()
    and exists (select 1 from memberships me where me.org_id = app_org_id() and me.user_id = app_user_id())
$$;--> statement-breakpoint

-- Groups --------------------------------------------------------------------

create function chat_note(p_chat uuid, p_note jsonb) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
declare new_id uuid;
begin
  -- Held first, so that messages and notes keep their order.
  perform 1 from chats where id = p_chat for update;
  insert into chat_messages (org_id, chat_id, sender_id, client_id, note)
    values (app_org_id(), p_chat, app_user_id(), gen_random_uuid(), p_note) returning id into new_id;
  update chats set last_message_id = new_id where id = p_chat;
end $$;--> statement-breakpoint
-- Not for the app itself, only for the functions here.
revoke execute on function chat_note(uuid, jsonb) from public;--> statement-breakpoint

-- An admin of the group. When all of them left the team, whoever is in it longest.
create function is_chat_admin(p_chat uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, public as $$
  select coalesce((
    select m.user_id = app_user_id() or (m.is_admin and exists (
      select 1 from chat_members me where me.chat_id = p_chat and me.user_id = app_user_id() and me.is_admin))
    from chat_members m
    join chats c on c.id = m.chat_id and c.kind = 'group' and c.org_id = app_org_id()
    join memberships t on t.org_id = m.org_id and t.user_id = m.user_id
    where m.chat_id = p_chat
    order by m.is_admin desc, m.joined_at, m.user_id limit 1), false)
$$;--> statement-breakpoint

create function put_in_group(p_chat uuid, p_people uuid[]) returns uuid[] language plpgsql
security definer set search_path = pg_catalog, public as $$
declare added uuid[];
begin
  if exists (select 1 from unnest(p_people) p where not exists (
      select 1 from memberships m join chat_person_keys k on k.org_id = m.org_id and k.user_id = m.user_id
        and k.replaced_at is null
      where m.org_id = app_org_id() and m.user_id = p))
  then raise exception 'Somebody is not in the team or has no chat PIN' using errcode = 'check_violation'; end if;
  with new_ones as (
    insert into chat_members (org_id, chat_id, user_id) select distinct app_org_id(), p_chat, p from unnest(p_people) p
    on conflict do nothing returning user_id)
  select coalesce(array_agg(user_id), '{}') into added from new_ones;
  if (select count(*) from chat_members where chat_id = p_chat) > 200
  then raise exception 'Too many people' using errcode = 'check_violation'; end if;
  return added;
end $$;--> statement-breakpoint
revoke execute on function put_in_group(uuid, uuid[]) from public;--> statement-breakpoint

create function create_group_chat(p_name text, p_people uuid[]) returns uuid language plpgsql
security definer set search_path = pg_catalog, public as $$
declare new_id uuid;
begin
  if not exists (select 1 from memberships m where m.org_id = app_org_id() and m.user_id = app_user_id())
  then raise exception 'Not in this team' using errcode = 'insufficient_privilege'; end if;
  insert into chats (org_id, kind, name) values (app_org_id(), 'group', p_name) returning id into new_id;
  perform put_in_group(new_id, p_people || app_user_id());
  update chat_members set is_admin = true where chat_id = new_id and user_id = app_user_id();
  perform chat_note(new_id, jsonb_build_object('kind', 'created', 'name', p_name));
  return new_id;
end $$;--> statement-breakpoint

create function add_to_group(p_chat uuid, p_people uuid[]) returns void language plpgsql
security definer set search_path = pg_catalog, public as $$
declare one uuid;
begin
  if not is_chat_admin(p_chat) then raise exception 'Not an admin of this group' using errcode = 'insufficient_privilege'; end if;
  foreach one in array put_in_group(p_chat, p_people) loop
    perform chat_note(p_chat, jsonb_build_object('kind', 'added', 'person', one));
  end loop;
end $$;--> statement-breakpoint

-- An admin takes somebody out, or somebody leaves by themselves.
create function take_from_group(p_chat uuid, p_person uuid) returns void language plpgsql
security definer set search_path = pg_catalog, public as $$
declare leaves boolean := p_person = app_user_id();
begin
  if not exists (select 1 from chat_members m join chats c on c.id = m.chat_id and c.kind = 'group'
      where m.org_id = app_org_id() and m.chat_id = p_chat and m.user_id = app_user_id())
    or not (leaves or is_chat_admin(p_chat))
  then raise exception 'Not an admin of this group' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from chat_members where chat_id = p_chat and user_id = p_person) then return; end if;
  perform chat_note(p_chat, jsonb_build_object('kind', case when leaves then 'left' else 'removed' end, 'person', p_person));
  delete from chat_members where chat_id = p_chat and user_id = p_person;
end $$;--> statement-breakpoint

create function set_group_admin(p_chat uuid, p_person uuid, p_admin boolean) returns void language plpgsql
security definer set search_path = pg_catalog, public as $$
begin
  if not is_chat_admin(p_chat) then raise exception 'Not an admin of this group' using errcode = 'insufficient_privilege'; end if;
  update chat_members set is_admin = p_admin where chat_id = p_chat and user_id = p_person and is_admin <> p_admin;
  if found then
    perform chat_note(p_chat, jsonb_build_object('kind', case when p_admin then 'madeAdmin' else 'noAdmin' end, 'person', p_person));
  end if;
end $$;--> statement-breakpoint

create function rename_group(p_chat uuid, p_name text) returns void language plpgsql
security definer set search_path = pg_catalog, public as $$
begin
  if not is_chat_admin(p_chat) then raise exception 'Not an admin of this group' using errcode = 'insufficient_privilege'; end if;
  update chats set name = p_name where id = p_chat and name <> p_name;
  if found then perform chat_note(p_chat, jsonb_build_object('kind', 'renamed', 'name', p_name)); end if;
end $$;--> statement-breakpoint

-- The same list as before, now with the names of groups.
drop function chat_overview();--> statement-breakpoint
create function chat_overview() returns table (
  id uuid, name text, people text[], messages bigint, last_at timestamptz
) language sql stable security definer set search_path = pg_catalog, public as $$
  select c.id, c.name,
    (select array_agg(case when exists (select 1 from memberships s where s.org_id = c.org_id and s.user_id = u.id)
        then u.name else u.name || ' (left)' end order by u.name)
      from users u where u.id in (
        select m.user_id from chat_members m where m.chat_id = c.id
        union select w.sender_id from chat_messages w where w.chat_id = c.id)),
    count(*), max(g.sent_at)
  from chats c join chat_messages g on g.chat_id = c.id and g.note is null
  where c.org_id = app_org_id() and app_is_owner()
  group by c.id order by max(g.sent_at) desc limit 500
$$;--> statement-breakpoint
revoke execute on function chat_directory(), is_chat_admin(uuid), create_group_chat(text, uuid[]),
  add_to_group(uuid, uuid[]), take_from_group(uuid, uuid), set_group_admin(uuid, uuid, boolean),
  rename_group(uuid, text), chat_overview() from public;--> statement-breakpoint
grant execute on function chat_directory(), is_chat_admin(uuid), create_group_chat(text, uuid[]),
  add_to_group(uuid, uuid[]), take_from_group(uuid, uuid), set_group_admin(uuid, uuid, boolean),
  rename_group(uuid, text), chat_overview() to keel_app;
