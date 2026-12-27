-- Customers, vendors, items and accounts belong to branches: a list of branches, or none for all.
create function app_in_view(p_branches uuid[]) returns boolean language sql stable
  as $$ select p_branches is null or app_all_branches() or p_branches && app_branch_ids() $$;--> statement-breakpoint
grant execute on function app_in_view(uuid[]) to keel_app;--> statement-breakpoint

drop policy app_contacts on contacts;--> statement-breakpoint
create policy app_contacts on contacts to keel_app
  using (org_id = (select app_org_id()) and app_in_view(branch_ids))
  with check (org_id = (select app_org_id()) and app_in_view(branch_ids));--> statement-breakpoint

drop policy app_items on items;--> statement-breakpoint
create policy app_items on items to keel_app
  using (org_id = (select app_org_id()) and app_in_view(branch_ids))
  with check (org_id = (select app_org_id()) and app_in_view(branch_ids));--> statement-breakpoint
grant update (branch_ids) on items to keel_app;--> statement-breakpoint

drop policy app_accounts on accounts;--> statement-breakpoint
create policy app_accounts on accounts to keel_app
  using (org_id = (select app_org_id()) and app_in_view(branch_ids))
  with check (org_id = (select app_org_id()) and app_in_view(branch_ids));--> statement-breakpoint

-- A rate goes with its item, which the policy above already hides or shows.
drop policy app_item_gst_rates on item_gst_rates;--> statement-breakpoint
create policy app_item_gst_rates on item_gst_rates to keel_app
  using (org_id = (select app_org_id()) and exists (select 1 from items i where i.id = item_id))
  with check (org_id = (select app_org_id()) and exists (select 1 from items i where i.id = item_id));--> statement-breakpoint

-- What is here already stays visible where it was used, and otherwise in the head office.
-- The accounts stay as they are, open to every branch.
update contacts c set branch_ids = coalesce(
  (select array_agg(distinct used.branch_id) from (
    select d.branch_id from documents d where d.contact_id = c.id
    union all
    select p.branch_id from payments p where p.contact_id = c.id) used),
  (select array[b.id] from branches b where b.org_id = c.org_id and b.head_office));--> statement-breakpoint

update items i set branch_ids = coalesce(
  (select array_agg(distinct used.branch_id) from (
    select d.branch_id from document_lines l join documents d on d.id = l.document_id
      where l.item_id = i.id
    union all
    select s.branch_id from branch_stock s where s.item_id = i.id
    union all
    select m.branch_id from stock_movements m where m.item_id = i.id
    union all
    select t.to_branch_id from stock_transfers t
      where t.org_id = i.org_id
        and t.lines @> jsonb_build_array(jsonb_build_object('itemId', i.id))) used),
  (select array[b.id] from branches b where b.org_id = i.org_id and b.head_office));
