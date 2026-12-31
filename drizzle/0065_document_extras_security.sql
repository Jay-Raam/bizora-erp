grant select (demo) on users to keel_app;--> statement-breakpoint
alter table document_files enable row level security;--> statement-breakpoint
grant select, insert, delete on document_files to keel_app;--> statement-breakpoint
create policy app_document_files on document_files to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint
alter table document_comments enable row level security;--> statement-breakpoint
grant select, insert on document_comments to keel_app;--> statement-breakpoint
create policy app_document_comments on document_comments to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint
alter table payment_reminders enable row level security;--> statement-breakpoint
grant select, insert on payment_reminders to keel_app;--> statement-breakpoint
create policy app_payment_reminders on payment_reminders to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])))
  with check (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint
alter table reminder_settings enable row level security;--> statement-breakpoint
grant select, insert on reminder_settings to keel_app;--> statement-breakpoint
grant update (active, days, message, saved_by) on reminder_settings to keel_app;--> statement-breakpoint
create policy app_reminder_settings on reminder_settings to keel_app
  using (org_id = (select app_org_id())) with check (org_id = (select app_org_id()));--> statement-breakpoint

-- The background process works for no particular person. It may ask only which reminders are
-- due, and then opens each organisation by itself.
create function reminders_due(p_today date)
returns table (document_id uuid, branch_id uuid, saved_by uuid, slug text, email text, message text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select d.id, d.branch_id, s.saved_by, o.slug, c.email, s.message
  from reminder_settings s
  join organisations o on o.id = s.org_id and o.closed_at is null
  join documents d on d.org_id = s.org_id and d.kind = 'invoice' and d.status = 'open' and d.settled < d.total
  join contacts c on c.org_id = d.org_id and c.id = d.contact_id and c.email <> ''
  where s.active and exists (
    -- A day that was missed is caught up within two days.
    select 1 from unnest(s.days) n
    where p_today - (d.due_date + n) between 0 and 2 and not exists (
      select 1 from payment_reminders r
      where r.org_id = d.org_id and r.document_id = d.id
        and (r.sent_at at time zone 'Asia/Kolkata')::date >= d.due_date + n))
  order by d.due_date limit 1000
$$;--> statement-breakpoint
revoke execute on function reminders_due(date) from public;--> statement-breakpoint
grant execute on function reminders_due(date) to keel_app;
