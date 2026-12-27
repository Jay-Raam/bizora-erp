-- Rights are now given for each page and action. Every role gets the new names of what it had, so
-- that nobody loses anything. Whoever could change a page can now always see it too. The old names stay: the version of the app before this one
-- still reads them while the new one starts, and the new one ignores them.
insert into role_permissions (org_id, role_id, permission)
select p.org_id, p.role_id, unnest(new_names.names)
from role_permissions p join (values
  ('organisation.manage', '{organisation.edit,papers.edit}'::text[]),
  ('branch.manage', '{branch.add,branch.edit,branch.delete}'),
  ('role.manage', '{role.view,role.add,role.edit,role.delete}'),
  ('team.view', '{role.view}'),
  ('team.manage', '{team.view,role.view,team.add,team.edit,team.delete}'),
  ('history.view', '{invoice.history,quote.history,creditNote.history,customer.history,bill.history,purchaseOrder.history,debitNote.history,vendor.history,item.history,transfer.history,journal.history,employee.history,payroll.history,role.history}'),
  ('invoice.view', '{quote.view,creditNote.view,receipt.view,customer.view,salesReport.view}'),
  ('bill.view', '{purchaseOrder.view,debitNote.view,payment.view,vendor.view,purchaseReport.view}'),
  ('invoice.create', '{invoice.view,quote.view,creditNote.view,customer.view,invoice.add,invoice.edit,invoice.delete,quote.add,quote.edit,quote.delete,creditNote.add,creditNote.delete}'),
  ('bill.create', '{bill.view,purchaseOrder.view,debitNote.view,vendor.view,bill.add,bill.edit,bill.delete,purchaseOrder.add,purchaseOrder.edit,purchaseOrder.delete,debitNote.add,debitNote.delete}'),
  ('receipt.create', '{receipt.view,receipt.add,receipt.delete}'),
  ('payment.create', '{payment.view,payment.add,payment.delete}'),
  ('contact.manage', '{customer.view,customer.add,customer.edit,customer.delete,vendor.view,vendor.add,vendor.edit,vendor.delete}'),
  ('document.sign', '{signature.add}'),
  ('stock.view', '{item.view,transfer.view,adjustment.view,stockReport.view}'),
  ('stock.adjust', '{adjustment.view,adjustment.add}'),
  ('stock.transfer', '{transfer.view,transfer.add,transfer.edit,transfer.delete}'),
  ('item.manage', '{item.view,item.add,item.edit,item.delete}'),
  ('accounting.view', '{account.view,journal.view,trialBalance.view,closing.view,moneyAhead.view,financeReport.view}'),
  ('journal.create', '{journal.view,journal.add,journal.edit,journal.delete}'),
  ('account.manage', '{account.view,account.add,account.edit,account.delete}'),
  ('period.close', '{closing.view,closing.add,closing.edit}'),
  ('bank.match', '{bank.add,bank.edit,bank.delete}'),
  ('approvalRule.manage', '{approvalRule.view,approvalRule.add,approvalRule.edit,approvalRule.delete}'),
  ('approval.decide', '{invoice.approve,creditNote.approve,bill.approve,purchaseOrder.approve,debitNote.approve,payment.approve,adjustment.approve,journal.approve,closing.approve,attendance.approve,leave.approve,salary.approve,payroll.approve}'),
  ('gst.view', '{gstReturn.view,gstMatching.view}'),
  ('gst.file', '{gstReturn.view,gstReturn.edit,gstMatching.view,gstMatching.add}'),
  ('data.export', '{export.view}'),
  ('employee.view', '{peopleReport.view}'),
  ('employee.edit', '{employee.view,employee.add,employee.delete}'),
  ('employee.files', '{employeeFile.view,employeeFile.add,employeeFile.delete}'),
  ('attendance.manage', '{attendance.view,attendance.add,attendance.edit,leave.view,leave.add,leave.delete,attendanceReport.view}'),
  ('attendance.close', '{attendanceMonth.add,attendanceMonth.edit}'),
  ('people.setup', '{workingTime.edit}'),
  ('employee.viewSalary', '{salary.view,payReport.view}'),
  ('salary.change', '{salary.view,salary.edit}'),
  ('payroll.run', '{payroll.edit}'),
  ('payroll.setup', '{paySetup.edit}')
) as new_names (old_name, names) on new_names.old_name = p.permission
on conflict do nothing;
--> statement-breakpoint
grant update (start_page, closed_at) on roles to keel_app;
