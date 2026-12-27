import "server-only"
// Each of these registers how its records behave in an approval. Anything that decides or
// expires approvals must import this file first.
import "./closing/closing.service"
import "./journals/journals.service"
import "./documents/documents.service"
import "./payments/payments.service"
import "./stock/adjustments.service"
import "./attendance/attendance.service"
import "./leave/leave.service"
import "./payroll/pay-run.service"
import "./payroll/salaries.service"
