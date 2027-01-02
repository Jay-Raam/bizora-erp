-- As before. An order opens again too, when one of its parts is cancelled.
create or replace function document_issued() returns trigger language plpgsql as $$
declare this_transaction text := pg_current_xact_id()::text;
begin
  if old.kind in ('purchaseOrder', 'bill')
    and (old.status = 'open' or (old.kind = 'purchaseOrder' and old.status = 'closed'))
    and (new.revision = old.revision + 1
      or (new.revision = old.revision and old.revised_in = this_transaction))
  then
    if (new.id, new.org_id, new.kind, new.branch_id, new.contact_id, new.number, new.self_number,
        new.status, new.settled - new.tds, new.source_id, new.tax_period, new.created_by)
      is distinct from
      (old.id, old.org_id, old.kind, old.branch_id, old.contact_id, old.number, old.self_number,
        old.status, old.settled - old.tds, old.source_id, old.tax_period, old.created_by)
      or (old.kind = 'bill' and new.date <> old.date)
    then
      raise exception 'This part of an issued document cannot be changed' using errcode = 'KL005';
    end if;
    new.revised_in := this_transaction;
    return new;
  end if;
  if old.kind in ('goodsReceipt', 'deliveryChallan', 'salesOrder', 'purchaseOrder')
    and old.status = 'closed' and new.status = 'open'
    and to_jsonb(new) - 'status' = to_jsonb(old) - 'status' then
    return new;
  end if;
  -- A change that was asked for can be dropped even after the order was closed.
  if old.status in ('closed', 'cancelled', 'discarded')
    and to_jsonb(new) - 'pending_change' <> to_jsonb(old) - 'pending_change' then
    raise exception 'A finished document cannot be changed' using errcode = 'KL005';
  end if;
  if old.status = 'open' and (
    to_jsonb(new) - '{settled,status,pending_change,version}'::text[]
      <> to_jsonb(old) - '{settled,status,pending_change,version}'::text[]
    or new.status not in ('open', 'closed', 'cancelled')
  ) then
    raise exception 'An issued document cannot be changed' using errcode = 'KL005';
  end if;
  return new;
end $$;
