-- Totals for each day ------------------------------------------------------

alter table ledger_days enable row level security;--> statement-breakpoint
grant select on ledger_days to keel_app;--> statement-breakpoint
create policy app_ledger_days on ledger_days for select to keel_app
  using (org_id = (select app_org_id())
    and ((select app_all_branches()) or branch_id = any ((select app_branch_ids())::uuid[])));--> statement-breakpoint

-- Runs when the transaction commits, once every line is there. Adding to the days last keeps the
-- time short in which two people who post on the same day wait for each other. An entry always
-- takes its days in the same order, so that two of them never wait for each other in a circle.
create or replace function journal_entry_balanced() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if (select count(*) from journal_lines where entry_id = new.id) < 2 or exists (
    select 1 from journal_lines where entry_id = new.id
    group by branch_id having sum(debit) <> sum(credit)
  ) then
    raise exception 'Entry % does not balance', new.number using errcode = 'KL002';
  end if;
  insert into ledger_days as day (org_id, account_id, date, branch_id, debit, credit)
    select org_id, account_id, date, branch_id, sum(debit), sum(credit)
    from journal_lines where entry_id = new.id
    group by org_id, account_id, date, branch_id order by account_id, date, branch_id
  on conflict (org_id, account_id, date, branch_id)
    do update set debit = day.debit + excluded.debit, credit = day.credit + excluded.credit;
  return null;
end $$;--> statement-breakpoint

insert into ledger_days (org_id, account_id, date, branch_id, debit, credit)
  select org_id, account_id, date, branch_id, sum(debit), sum(credit) from journal_lines group by 1, 2, 3, 4;--> statement-breakpoint

-- Lists ---------------------------------------------------------------------
-- With the added columns PostgreSQL counts and adds up from the index alone.

create index documents_totals on documents (org_id, kind, status) include (branch_id, total, settled);--> statement-breakpoint
create index payments_totals on payments (org_id, kind) include (branch_id);--> statement-breakpoint
drop index documents_due;--> statement-breakpoint
create index documents_due on documents (org_id, due_date) include (branch_id, kind, total, settled)
  where status = 'open' and settled < total;--> statement-breakpoint

-- Search ----------------------------------------------------------------------
-- Behind row-level security PostgreSQL may not use an index for "ilike". These functions check the
-- organisation and the branches themselves, and give back only the ids.

create extension if not exists pg_trgm;--> statement-breakpoint
create index documents_number_text on documents using gin (number gin_trgm_ops, reference gin_trgm_ops);--> statement-breakpoint
create index payments_number_text on payments using gin (number gin_trgm_ops, reference gin_trgm_ops);--> statement-breakpoint
create index contacts_name_text on contacts using gin (name gin_trgm_ops);--> statement-breakpoint

create function find_documents(p_kind text, p_pattern text) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select d.id from documents d
  where d.org_id = (select app_org_id()) and d.kind = p_kind
    and ((select app_all_branches()) or d.branch_id = any ((select app_branch_ids())::uuid[]))
    and (d.number ilike p_pattern or d.reference ilike p_pattern)
  union
  select d.id from contacts c join documents d on d.org_id = c.org_id and d.contact_id = c.id
  where c.org_id = (select app_org_id()) and c.name ilike p_pattern and d.kind = p_kind
    and ((select app_all_branches()) or d.branch_id = any ((select app_branch_ids())::uuid[]))
$$;--> statement-breakpoint
create function find_payments(p_kind text, p_pattern text) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select p.id from payments p
  where p.org_id = (select app_org_id()) and p.kind = p_kind
    and ((select app_all_branches()) or p.branch_id = any ((select app_branch_ids())::uuid[]))
    and (p.number ilike p_pattern or p.reference ilike p_pattern)
  union
  select p.id from contacts c join payments p on p.org_id = c.org_id and p.contact_id = c.id
  where c.org_id = (select app_org_id()) and c.name ilike p_pattern and p.kind = p_kind
    and ((select app_all_branches()) or p.branch_id = any ((select app_branch_ids())::uuid[]))
$$;--> statement-breakpoint
revoke execute on function find_documents(text, text), find_payments(text, text) from public;--> statement-breakpoint
grant execute on function find_documents(text, text), find_payments(text, text) to keel_app;--> statement-breakpoint

-- Sales and purchases by item -----------------------------------------------
-- The policy of the lines looks for the document of every single line, which is slow for a year.
-- This checks the organisation and the branches once, at the documents. A document that was
-- cancelled counts in its own month, and comes off in the month of the cancellation.
create function traded_items(p_side text, p_from date, p_to date)
returns table (item_id uuid, description text, quantity numeric, taxable numeric, cost numeric)
language sql stable security definer set search_path = pg_catalog, public as $$
  with kinds as (
    select case p_side when 'sales' then 'invoice' else 'bill' end as plus,
           case p_side when 'sales' then 'creditNote' else 'debitNote' end as minus
  ), traded as (
    select d.id, d.kind = k.plus or d.returns_stock as moves_goods,
           case when e.source_type in (k.plus, k.minus || '.cancelled') then 1 else -1 end as sign
    from kinds k
    join journal_entries e on e.source_type in (k.plus, k.minus, k.plus || '.cancelled', k.minus || '.cancelled')
    join documents d on d.org_id = e.org_id and d.id = e.source_id
    where e.org_id = (select app_org_id()) and e.date between p_from and p_to
      and ((select app_all_branches()) or d.branch_id = any ((select app_branch_ids())::uuid[]))
  )
  select l.item_id, case when l.item_id is null then l.description end,
         sum(t.sign * l.quantity), sum(t.sign * l.taxable),
         sum(case when t.moves_goods then t.sign * l.cost else 0 end)
  from traded t join document_lines l on l.document_id = t.id
  where l.org_id = (select app_org_id())
  group by 1, 2
$$;--> statement-breakpoint
revoke execute on function traded_items(text, date, date) from public;--> statement-breakpoint
grant execute on function traded_items(text, date, date) to keel_app;
