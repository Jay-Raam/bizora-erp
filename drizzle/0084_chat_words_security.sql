alter table chat_word_rules enable row level security;--> statement-breakpoint
-- The list goes to every device, because that is where messages are checked.
grant select, insert on chat_word_rules to keel_app;--> statement-breakpoint
grant update (is_on, uses_starter, words) on chat_word_rules to keel_app;--> statement-breakpoint
create policy app_chat_word_rules_read on chat_word_rules for select to keel_app
  using (org_id = (select app_org_id()));--> statement-breakpoint
create policy app_chat_word_rules_add on chat_word_rules for insert to keel_app
  with check (org_id = (select app_org_id()) and (select app_is_owner()));--> statement-breakpoint
create policy app_chat_word_rules_change on chat_word_rules for update to keel_app
  using (org_id = (select app_org_id()) and (select app_is_owner()));--> statement-breakpoint

-- Reports are reached only through the functions below, so that nobody can look who reported them.
alter table chat_reports enable row level security;--> statement-breakpoint

alter table chat_stops enable row level security;--> statement-breakpoint
grant select on chat_stops to keel_app;--> statement-breakpoint
create policy app_chat_stops_read on chat_stops for select to keel_app
  using (org_id = (select app_org_id())
    and (user_id = (select app_user_id()) or (select app_is_owner())));--> statement-breakpoint

-- Copies the message as it is now, so that deleting it afterwards does not help. Not of a status:
-- of that nothing is left after a day, also not for the owner.
create function report_message(p_message uuid, p_reason text) returns boolean language plpgsql
security definer set search_path = pg_catalog, public as $$
declare one chat_messages; first boolean;
begin
  select g.* into one from chat_messages g
  join chats c on c.id = g.chat_id and c.kind <> 'status'
  join chat_members m on m.chat_id = g.chat_id and m.user_id = app_user_id() and g.sent_at >= m.joined_at
  where g.id = p_message and g.org_id = app_org_id() and g.sealed is not null and g.sender_id <> app_user_id();
  if not found then return false; end if;
  first := not exists (select 1 from chat_reports r where r.message_id = one.id and r.done_at is null);
  insert into chat_reports (org_id, chat_id, message_id, reported_by, author_id, reason, version,
      sender_keys_id, client_id, sent_at, sealed)
    values (one.org_id, one.chat_id, one.id, app_user_id(), one.sender_id, p_reason, one.version,
      one.sender_keys_id, one.client_id, one.sent_at, one.sealed)
    on conflict (message_id, reported_by) do nothing;
  if found and first then
    insert into push_notices (org_id, user_id, tag, title, body, path, badge)
    select o.id, m.user_id, 'report-' || one.id, o.name, 'A message in the chat was reported',
      '/o/' || o.slug || '/b/all/settings/chat', 1
    from organisations o join memberships m on m.org_id = o.id and m.is_owner
    where o.id = one.org_id and o.closed_at is null and m.user_id <> app_user_id()
      and exists (select 1 from push_devices d where d.user_id = m.user_id);
  end if;
  return true;
end $$;--> statement-breakpoint

create function open_reports() returns integer language sql stable security definer
set search_path = pg_catalog, public as $$
  select count(distinct r.message_id)::int from chat_reports r
  where r.org_id = app_org_id() and r.done_at is null and app_is_owner()
$$;--> statement-breakpoint

-- Each message once, however many people reported it, with the key of its chat for the owner.
create function reported_messages() returns table (
  message_id uuid, chat_id uuid, chat_name text, author_id uuid, author_name text, reasons text[],
  reporters text[], before integer, sent_at timestamptz, version integer, sender_keys_id uuid,
  signing_key text, client_id uuid, sealed text, admin_key_id uuid, admin_sealed text, maker_signing_key text
) language sql stable security definer set search_path = pg_catalog, public as $$
  select f.message_id, f.chat_id, c.name, f.author_id, a.name,
    (select array_agg(distinct r.reason) from chat_reports r where r.message_id = f.message_id and r.done_at is null),
    (select array_agg(distinct u.name) from chat_reports r join users u on u.id = r.reported_by
      where r.message_id = f.message_id and r.done_at is null),
    (select count(distinct r.message_id)::int from chat_reports r
      where r.org_id = f.org_id and r.author_id = f.author_id and r.message_id <> f.message_id
        and r.created_at < f.created_at),
    f.sent_at, f.version, f.sender_keys_id, s.signing_key, f.client_id, f.sealed,
    k.admin_key_id, k.admin_sealed, w.signing_key
  from (select distinct on (r.message_id) r.* from chat_reports r
      where r.org_id = app_org_id() and r.done_at is null and r.sealed is not null and app_is_owner()
      order by r.message_id, r.created_at) f
  join chats c on c.id = f.chat_id
  join users a on a.id = f.author_id
  join chat_person_keys s on s.id = f.sender_keys_id
  join chat_keys k on k.chat_id = f.chat_id and k.version = f.version
  join chat_person_keys w on w.id = k.made_by
  order by f.created_at desc limit 200
$$;--> statement-breakpoint

create function finish_report(p_message uuid) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if not app_is_owner() then raise exception 'Not the owner' using errcode = 'insufficient_privilege'; end if;
  update chat_reports set done_at = now(), sealed = null
    where message_id = p_message and org_id = app_org_id() and done_at is null;
end $$;--> statement-breakpoint

-- Gives the name back, or nothing when it is not somebody who can be stopped.
create function stop_writing(p_user uuid, p_days integer) returns text language plpgsql security definer
set search_path = pg_catalog, public as $$
declare found_name text;
begin
  if not app_is_owner() then raise exception 'Not the owner' using errcode = 'insufficient_privilege'; end if;
  select u.name into found_name from memberships m join users u on u.id = m.user_id
    where m.org_id = app_org_id() and m.user_id = p_user and not m.is_owner;
  if found_name is null then return null; end if;
  if p_days is null then
    delete from chat_stops where org_id = app_org_id() and user_id = p_user;
  else
    insert into chat_stops (org_id, user_id, until, stopped_by)
      values (app_org_id(), p_user, now() + make_interval(days => p_days), app_user_id())
      on conflict (org_id, user_id) do update
        set until = excluded.until, stopped_by = excluded.stopped_by, created_at = now();
  end if;
  return found_name;
end $$;--> statement-breakpoint

-- As before, and not while the owner stopped them.
create or replace function app_may_write(p_chat uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, public as $$
  select coalesce((
    select case c.kind
      when 'status' then c.source = app_user_id()
      when 'channel' then c.closed_at is null and (app_is_owner() or m.is_admin)
      else true end
    from chats c join chat_members m on m.chat_id = c.id and m.user_id = app_user_id()
    where c.id = p_chat and c.org_id = app_org_id()), false)
    and not exists (select 1 from chat_stops s
      where s.org_id = app_org_id() and s.user_id = app_user_id() and s.until > now())
$$;--> statement-breakpoint

revoke execute on function report_message(uuid, text), open_reports(), reported_messages(),
  finish_report(uuid), stop_writing(uuid, integer) from public;--> statement-breakpoint
grant execute on function report_message(uuid, text), open_reports(), reported_messages(),
  finish_report(uuid), stop_writing(uuid, integer) to keel_app;
