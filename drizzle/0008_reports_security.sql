-- GST returns and what vendors reported: only for people who work in the whole organisation.

alter table gst_returns enable row level security;--> statement-breakpoint
alter table vendor_reports enable row level security;--> statement-breakpoint
grant select, insert on gst_returns to keel_app;--> statement-breakpoint
grant update (undone_at) on gst_returns to keel_app;--> statement-breakpoint
create policy app_gst_returns on gst_returns to keel_app
  using (org_id = app_org_id() and app_all_branches()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
grant select, insert, delete on vendor_reports to keel_app;--> statement-breakpoint
create policy app_vendor_reports on vendor_reports to keel_app
  using (org_id = app_org_id() and app_all_branches()) with check (org_id = app_org_id() and app_all_branches());--> statement-breakpoint
grant update (tax_period, received_tax_period) on stock_transfers to keel_app;--> statement-breakpoint
grant update (cash_flow) on accounts to keel_app;--> statement-breakpoint

-- Where money shows in the cash flow -------------------------------------

create function set_cash_flows(p_org uuid) returns void language sql as $$
  update accounts set cash_flow = case
      when type = 'equity' or code = '2300' then 'financing'
      when code in ('1500', '1590') then 'investing'
      else 'operating' end
  where org_id = p_org
$$;--> statement-breakpoint
grant execute on function set_cash_flows(uuid) to keel_app;--> statement-breakpoint
select set_cash_flows(id) from organisations;--> statement-breakpoint

-- Someone who works in one branch may ask which months are filed, but not see the returns.
create function gst_months_filed(p_gstin text, p_form text) returns table (period text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select r.period from gst_returns r
  where r.org_id = app_org_id() and r.gstin = p_gstin and r.form = p_form and r.undone_at is null
$$;--> statement-breakpoint
revoke execute on function gst_months_filed(text, text) from public;--> statement-breakpoint
grant execute on function gst_months_filed(text, text) to keel_app;--> statement-breakpoint

-- The lock ----------------------------------------------------------------
-- Filing takes the lock of its month for itself. Documents share it. So nothing can slip into
-- a month in the moment it is being filed.

create function gst_lock_key(p_org uuid, p_gstin text, p_form text, p_period text) returns bigint
language sql immutable as $$ select hashtextextended(concat_ws('|', p_org, p_gstin, p_form, p_period), 0) $$;--> statement-breakpoint
grant execute on function gst_lock_key(uuid, text, text, text) to keel_app;--> statement-breakpoint

create function check_gst_month(p_org uuid, p_gstin text, p_form text, p_period text) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_period is null or p_gstin is null then return; end if;
  perform pg_advisory_xact_lock_shared(gst_lock_key(p_org, p_gstin, p_form, p_period));
  if exists (select 1 from gst_returns where org_id = p_org and gstin = p_gstin and form = p_form
             and period = p_period and undone_at is null) then
    raise exception 'The % of % is filed', p_form, p_period using errcode = 'KL007';
  end if;
end $$;--> statement-breakpoint
revoke execute on function check_gst_month(uuid, text, text, text) from public;--> statement-breakpoint

create function document_gst_month() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if (old.status in ('draft', 'approval') and new.status = 'open') or (old.status = 'open' and new.status = 'cancelled') then
    if new.kind in ('invoice', 'creditNote') then
      perform check_gst_month(new.org_id, new.seller ->> 'gstin', 'GSTR-1', new.tax_period);
    elsif new.kind in ('bill', 'debitNote') then
      perform check_gst_month(new.org_id, new.buyer ->> 'gstin', 'GSTR-3B', new.tax_period);
    end if;
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger document_gst_month before update on documents
  for each row execute function document_gst_month();--> statement-breakpoint

create function transfer_gst_month() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if new.is_tax_invoice and (tg_op = 'INSERT' or new.status = 'cancelled') then
    perform check_gst_month(new.org_id, (select gstin from branches where id = new.from_branch_id), 'GSTR-1', new.tax_period);
  elsif new.is_tax_invoice and new.status = 'received' and old.status <> 'received' then
    perform check_gst_month(new.org_id, (select gstin from branches where id = new.to_branch_id), 'GSTR-3B', new.received_tax_period);
  end if;
  return new;
end $$;--> statement-breakpoint
create trigger transfer_gst_month before insert or update on stock_transfers
  for each row execute function transfer_gst_month();--> statement-breakpoint

create function gst_return_start() returns trigger language plpgsql security definer
set search_path = pg_catalog, public as $$
begin
  if tg_op = 'UPDATE' and old.undone_at is not null then
    raise exception 'This return was already opened again' using errcode = 'KL005';
  end if;
  perform pg_advisory_xact_lock(gst_lock_key(new.org_id, new.gstin, new.form, new.period));
  return new;
end $$;--> statement-breakpoint
create trigger gst_return_start before insert or update on gst_returns
  for each row execute function gst_return_start();--> statement-breakpoint

-- Documents from before months existed -------------------------------------

alter table documents disable trigger document_issued;--> statement-breakpoint
alter table documents disable trigger document_gst_month;--> statement-breakpoint
update documents set tax_period = to_char(date, 'YYYY-MM')
  where entry_id is not null
    and case when kind in ('invoice', 'creditNote') then seller ->> 'gstin' else buyer ->> 'gstin' end is not null;--> statement-breakpoint
alter table documents enable trigger document_issued;--> statement-breakpoint
alter table documents enable trigger document_gst_month;--> statement-breakpoint
alter table stock_transfers disable trigger transfer_gst_month;--> statement-breakpoint
update stock_transfers set tax_period = to_char(date, 'YYYY-MM'),
    received_tax_period = to_char(received_on, 'YYYY-MM')
  where is_tax_invoice;--> statement-breakpoint
alter table stock_transfers enable trigger transfer_gst_month;--> statement-breakpoint

-- Rights ------------------------------------------------------------------

update role_permissions set permission = 'data.export' where permission = 'invoice.export';--> statement-breakpoint
insert into role_permissions (org_id, role_id, permission)
  select r.org_id, r.id, p.permission from roles r join (values
    ('Admin', 'gst.view'), ('Admin', 'gst.file'), ('Accountant', 'gst.view'), ('Accountant', 'gst.file'),
    ('Auditor', 'gst.view')
  ) as p (role, permission) on p.role = r.name
  on conflict do nothing;
