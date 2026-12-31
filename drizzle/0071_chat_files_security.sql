alter table chat_files enable row level security;--> statement-breakpoint
grant select, insert on chat_files to keel_app;--> statement-breakpoint
grant update (message_id) on chat_files to keel_app;--> statement-breakpoint
create policy app_chat_files_read on chat_files for select to keel_app
  using (org_id = (select app_org_id()) and (chat_id = any ((select app_my_chats())::uuid[])
    or chat_id = any ((select app_opened_chats())::uuid[])));--> statement-breakpoint
create policy app_chat_files_add on chat_files for insert to keel_app
  with check (org_id = (select app_org_id()) and uploaded_by = (select app_user_id())
    and message_id is null and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint
create policy app_chat_files_keep on chat_files for update to keel_app
  using (org_id = (select app_org_id()) and uploaded_by = (select app_user_id())
    and chat_id = any ((select app_my_chats())::uuid[]));--> statement-breakpoint

-- What all chats of the organisation take together, also those that this person is not in.
create function chat_space() returns bigint language sql stable security definer
set search_path = pg_catalog, public as $$
  select coalesce(sum(bytes), 0) from chat_files where org_id = app_org_id() and erased_at is null
$$;--> statement-breakpoint

-- For the background process: files without a message, a day after they were sent, and those of
-- deleted messages. It learns only their numbers.
create function chat_files_due() returns table (id uuid) language sql stable security definer
set search_path = pg_catalog, public as $$
  select f.id from chat_files f left join chat_messages g on g.id = f.message_id
  where f.erased_at is null
    and (g.deleted_at is not null or (f.message_id is null and f.created_at < now() - interval '1 day'))
  order by f.created_at limit 100
$$;--> statement-breakpoint
create function chat_file_erased(p_file uuid) returns void language sql security definer
set search_path = pg_catalog, public as $$
  update chat_files f set erased_at = now()
  where f.id = p_file and f.id in (select due.id from chat_files_due() due)
$$;--> statement-breakpoint
revoke execute on function chat_space(), chat_files_due(), chat_file_erased(uuid) from public;--> statement-breakpoint
grant execute on function chat_space(), chat_files_due(), chat_file_erased(uuid) to keel_app;
