ALTER TABLE "document_lines" DROP CONSTRAINT "document_lines_quantity";--> statement-breakpoint
ALTER TABLE "document_lines" ADD COLUMN "per_unit" bigint DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "document_lines" ADD COLUMN "base_unit" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "pack_unit" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "pack_size" bigint;--> statement-breakpoint
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_quantity" CHECK ("document_lines"."quantity" > 0 and "document_lines"."per_unit" > 0);--> statement-breakpoint
grant update (pack_unit, pack_size) on items to keel_app;--> statement-breakpoint

-- As before, with boxes counted in the pieces that are in them.
create or replace function traded_items(p_side text, p_from date, p_to date)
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
      and (e.id = d.entry_id or e.reverses_id = d.entry_id)
    where e.org_id = (select app_org_id()) and e.date between p_from and p_to
      and ((select app_all_branches()) or d.branch_id = any ((select app_branch_ids())::uuid[]))
  )
  select l.item_id, case when l.item_id is null then l.description end,
         sum(t.sign * round(l.quantity * l.per_unit / 1000.0)), sum(t.sign * l.taxable),
         sum(case when t.moves_goods then t.sign * l.cost else 0 end)
  from traded t join document_lines l on l.document_id = t.id
  where l.org_id = (select app_org_id())
  group by 1, 2
$$;
