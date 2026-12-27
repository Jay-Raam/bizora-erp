-- Two organisations with the same name, created at the same moment, both looked for a free address
-- before either was saved. Now the second waits for the first.
create or replace function create_organisation(
  p_name text, p_trade text, p_slug text,
  p_branch_name text, p_branch_code text, p_branch_slug text, p_state_code text, p_gstin text
) returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare new_id uuid; free_slug text := p_slug;
begin
  if app_user_id() is null then raise exception 'Not signed in' using errcode = 'insufficient_privilege'; end if;
  perform pg_advisory_xact_lock(hashtextextended(app_user_id()::text, 2));
  if (select count(*) from organisations where created_by = app_user_id()) >= 20 then
    raise exception 'Too many organisations' using errcode = 'KL001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_slug, 3));
  while exists (select 1 from organisations where slug = free_slug) loop
    free_slug := p_slug || '-' || substr(md5(random()::text), 1, 4);
  end loop;
  insert into organisations (slug, name, trade, created_by)
    values (free_slug, p_name, p_trade, app_user_id()) returning id into new_id;
  insert into branches (org_id, slug, name, code, head_office, state_code, gstin)
    values (new_id, p_branch_slug, p_branch_name, p_branch_code, true, p_state_code, p_gstin);
  insert into memberships (org_id, user_id, is_owner) values (new_id, app_user_id(), true);
  return new_id;
end $$;
