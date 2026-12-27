-- Sales orders are new. Every role that could work with quotes can do the same with them.
insert into role_permissions (org_id, role_id, permission)
  select org_id, role_id, replace(permission, 'quote.', 'salesOrder.')
  from role_permissions where permission like 'quote.%'
on conflict do nothing;
