-- Bank statements and matching: only for people who work in the whole organisation, because one
-- bank account holds the money of every branch.

alter table bank_statements enable row level security;--> statement-breakpoint
alter table bank_lines enable row level security;--> statement-breakpoint
alter table bank_matches enable row level security;--> statement-breakpoint
alter table bank_match_entries enable row level security;--> statement-breakpoint
grant select, insert, delete on bank_statements, bank_lines, bank_matches, bank_match_entries to keel_app;--> statement-breakpoint
-- What the bank says never changes. A line can only be matched, or get a journal.
grant update (match_id, journal_id) on bank_lines to keel_app;--> statement-breakpoint
create policy app_bank_statements on bank_statements to keel_app
  using (org_id = app_org_id() and app_all_branches()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_bank_lines on bank_lines to keel_app
  using (org_id = app_org_id() and app_all_branches()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_bank_matches on bank_matches to keel_app
  using (org_id = app_org_id() and app_all_branches()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
create policy app_bank_match_entries on bank_match_entries to keel_app
  using (org_id = app_org_id() and app_all_branches()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint

-- The lines follow each other -------------------------------------------
-- Each balance is the one before it plus the amount, and no position is missing. So a line can
-- never be left out, come twice or belong to another account.

create function bank_lines_added() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if exists (
    select 1 from added n
    join bank_lines b on b.org_id = n.org_id and b.account_id = n.account_id
      and b.position in (n.position, n.position + 1)
    left join bank_lines p on p.org_id = b.org_id and p.account_id = b.account_id
      and p.position = b.position - 1
    where p.balance + b.amount <> b.balance
      or (p.id is null and exists (
        select 1 from bank_lines e where e.org_id = b.org_id and e.account_id = b.account_id
          and e.position < b.position))
  ) then
    raise exception 'The bank lines do not follow each other' using errcode = 'KL010';
  end if;
  return null;
end $$;--> statement-breakpoint
create trigger bank_lines_added after insert on bank_lines
  referencing new table as added for each statement execute function bank_lines_added();--> statement-breakpoint

create function bank_lines_removed() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if exists (select 1 from removed where match_id is not null) or exists (
    select 1 from (select distinct org_id, account_id from removed) r
    join bank_lines b on b.org_id = r.org_id and b.account_id = r.account_id
    group by r.org_id, r.account_id having max(b.position) - min(b.position) + 1 <> count(*)
  ) then
    raise exception 'These bank lines are still needed' using errcode = 'KL010';
  end if;
  return null;
end $$;--> statement-breakpoint
create trigger bank_lines_removed after delete on bank_lines
  referencing old table as removed for each statement execute function bank_lines_removed();--> statement-breakpoint

-- Matches add up ----------------------------------------------------------

create function check_bank_match(p_org uuid, p_match uuid) returns void language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  wanted bank_matches;
  things integer;
  difference numeric;
  strangers integer;
  last_day date;
begin
  select * into wanted from bank_matches where org_id = p_org and id = p_match;
  if not found then return; end if;
  select count(*), sum(amount), count(*) filter (where account_id <> wanted.account_id), max(date)
  into things, difference, strangers, last_day
  from (
    select account_id, amount, date from bank_lines where org_id = p_org and match_id = p_match
    union all
    select l.account_id, l.credit - l.debit, l.date
    from bank_match_entries m
    join journal_lines l on l.entry_id = m.entry_id and l.line_number = m.line_number
    where m.org_id = p_org and m.match_id = p_match
  ) parts;
  if things < 2 or difference <> 0 or strangers > 0 or last_day <> wanted.complete_on then
    raise exception 'Match % does not add up', p_match using errcode = 'KL010';
  end if;
end $$;--> statement-breakpoint
revoke execute on function check_bank_match(uuid, uuid) from public;--> statement-breakpoint

create function bank_match_changed() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if tg_table_name = 'bank_matches' then
    perform check_bank_match(new.org_id, new.id);
  elsif tg_table_name = 'bank_match_entries' then
    if tg_op = 'INSERT' then perform check_bank_match(new.org_id, new.match_id);
    else perform check_bank_match(old.org_id, old.match_id); end if;
  else
    perform check_bank_match(old.org_id, old.match_id);
    perform check_bank_match(new.org_id, new.match_id);
  end if;
  return null;
end $$;--> statement-breakpoint
-- They run when the transaction commits, once every part is there.
create constraint trigger bank_match_added after insert on bank_matches
  deferrable initially deferred for each row execute function bank_match_changed();--> statement-breakpoint
create constraint trigger bank_match_entry_changed after insert or delete on bank_match_entries
  deferrable initially deferred for each row execute function bank_match_changed();--> statement-breakpoint
create constraint trigger bank_line_matched after update of match_id on bank_lines
  deferrable initially deferred for each row
  when (old.match_id is distinct from new.match_id) execute function bank_match_changed();--> statement-breakpoint

-- Rights ------------------------------------------------------------------

insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, p.permission from roles r join (values
    ('Admin', 'bank.view'), ('Admin', 'bank.match'), ('Accountant', 'bank.view'), ('Accountant', 'bank.match'),
    ('Auditor', 'bank.view')
  ) as p (role, permission) on p.role = r.name
  on conflict do nothing;
