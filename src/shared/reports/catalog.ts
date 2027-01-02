import type { Permission } from "../permissions"

/** What a person chooses above a report. */
export type ReportNeeds =
  | "period"
  /** One day, such as a balance sheet. */
  | "day"
  /** Always as things are now. */
  | "now"

type Entry = {
  group: "Finance" | "Sales" | "Purchases" | "Stock" | "People" | "Payroll"
  label: string
  description: string
  right: Permission
  needs: ReportNeeds
  /** The period shown first. The financial year when left out. */
  usual?: "month" | "lastMonth"
  /** Can show branches side by side, or compare with an earlier period. */
  compares?: true
  /** Is about one customer or vendor. */
  contact?: "sales" | "purchases"
}

/** Every report. The server has one function for each, and the screens need nothing else. */
export const REPORTS = {
  profitAndLoss: {
    group: "Finance",
    label: "Profit and loss",
    description: "What was earned and spent",
    right: "financeReport.view",
    needs: "period",
    compares: true,
  },
  balanceSheet: {
    group: "Finance",
    label: "Balance sheet",
    description: "What the business owns and owes",
    right: "financeReport.view",
    needs: "day",
    compares: true,
  },
  cashFlow: {
    group: "Finance",
    label: "Cash flow",
    description: "Where money came from and went",
    right: "financeReport.view",
    needs: "period",
    compares: true,
  },
  generalLedger: {
    group: "Finance",
    label: "General ledger",
    description: "Every account with its opening, movement and closing",
    right: "financeReport.view",
    needs: "period",
  },
  budget: {
    group: "Finance",
    label: "Budget against actual",
    description: "What was meant to be earned and spent, and what was",
    right: "financeReport.view",
    needs: "period",
  },
  dayBook: {
    group: "Finance",
    label: "Day book",
    description: "Every entry, in order",
    right: "financeReport.view",
    needs: "period",
  },
  bankMatching: {
    group: "Finance",
    label: "Bank reconciliation",
    description: "Why the bank and the books differ on a day",
    right: "bank.view",
    needs: "day",
  },
  salesByCustomer: {
    group: "Sales",
    label: "Sales by customer",
    description: "Invoices less credit notes",
    right: "salesReport.view",
    needs: "period",
  },
  salesByItem: {
    group: "Sales",
    label: "Sales by item",
    description: "Quantity, amount and margin",
    right: "salesReport.view",
    needs: "period",
  },
  salesByPerson: {
    group: "Sales",
    label: "Sales by person",
    description: "By who wrote the invoice",
    right: "salesReport.view",
    needs: "period",
  },
  receivablesAgeing: {
    group: "Sales",
    label: "Receivables ageing",
    description: "Who owes us, and for how long",
    right: "salesReport.view",
    needs: "now",
  },
  customerStatement: {
    group: "Sales",
    label: "Customer statement",
    description: "Everything with one customer, to send to them",
    right: "salesReport.view",
    needs: "period",
    contact: "sales",
  },
  openSalesOrders: {
    group: "Sales",
    label: "Open sales orders",
    description: "What customers ordered and did not get yet",
    right: "salesReport.view",
    needs: "now",
  },
  customerTds: {
    group: "Sales",
    label: "TDS held back by customers",
    description: "To claim with the income tax",
    right: "salesReport.view",
    needs: "period",
  },
  purchasesByVendor: {
    group: "Purchases",
    label: "Purchases by vendor",
    description: "Bills less debit notes",
    right: "purchaseReport.view",
    needs: "period",
  },
  purchasesByItem: {
    group: "Purchases",
    label: "Purchases by item",
    description: "Quantity, amount and average rate",
    right: "purchaseReport.view",
    needs: "period",
  },
  payablesAgeing: {
    group: "Purchases",
    label: "Payables ageing",
    description: "Whom we owe, and for how long",
    right: "purchaseReport.view",
    needs: "now",
  },
  vendorStatement: {
    group: "Purchases",
    label: "Vendor statement",
    description: "Everything with one vendor",
    right: "purchaseReport.view",
    needs: "period",
    contact: "purchases",
  },
  openOrders: {
    group: "Purchases",
    label: "Open purchase orders",
    description: "Ordered, but no bill yet",
    right: "purchaseReport.view",
    needs: "now",
  },
  stockSummary: {
    group: "Stock",
    label: "Stock summary and value",
    description: "What was there, came, went and is left",
    right: "stockReport.view",
    needs: "period",
  },
  reorder: {
    group: "Stock",
    label: "Order again",
    description: "Items at or below their level",
    right: "stockReport.view",
    needs: "now",
  },
  slowMoving: {
    group: "Stock",
    label: "Slow-moving stock",
    description: "In stock, but not sold for 60 days or more",
    right: "stockReport.view",
    needs: "now",
  },
  headcount: {
    group: "People",
    label: "Headcount",
    description: "Who works where today, by department",
    right: "peopleReport.view",
    needs: "now",
  },
  joinersAndLeavers: {
    group: "People",
    label: "Joiners and leavers",
    description: "Who came and who went",
    right: "peopleReport.view",
    needs: "period",
  },
  attendanceSummary: {
    group: "People",
    label: "Attendance and overtime",
    description: "Days present, on leave and absent for each person",
    right: "attendanceReport.view",
    needs: "period",
    usual: "month",
  },
  leaveBalances: {
    group: "People",
    label: "Leave balances",
    description: "What everyone got, took and has left this year",
    right: "attendanceReport.view",
    needs: "now",
  },
  payrollRegister: {
    group: "Payroll",
    label: "Payroll register",
    description: "Earned, taken off and paid out for each person",
    right: "payReport.view",
    needs: "period",
    usual: "lastMonth",
  },
  payrollCost: {
    group: "Payroll",
    label: "Payroll cost",
    description: "What people cost, by branch and department",
    right: "payReport.view",
    needs: "period",
    usual: "lastMonth",
  },
  pfReport: {
    group: "Payroll",
    label: "Provident fund",
    description: "PF, pension and insurance for each person",
    right: "payReport.view",
    needs: "period",
    usual: "lastMonth",
  },
  esiReport: {
    group: "Payroll",
    label: "State insurance",
    description: "ESI for each person",
    right: "payReport.view",
    needs: "period",
    usual: "lastMonth",
  },
  professionalTaxReport: {
    group: "Payroll",
    label: "Professional tax",
    description: "What was taken off, by month",
    right: "payReport.view",
    needs: "period",
    usual: "lastMonth",
  },
  salaryYearReport: {
    group: "Payroll",
    label: "Salary and tax of the year",
    description: "Each person's pay and tax, for the yearly certificate",
    right: "payReport.view",
    needs: "period",
  },
  salaryTaxReport: {
    group: "Payroll",
    label: "Income tax on salaries",
    description: "Taxable pay and the tax taken off",
    right: "payReport.view",
    needs: "period",
    usual: "lastMonth",
  },
} as const satisfies Record<string, Entry>

export type ReportId = keyof typeof REPORTS
export const ALL_REPORTS = Object.keys(REPORTS) as ReportId[]
export const reportEntry = (id: ReportId): Entry => REPORTS[id]

/** "one" is a single column of figures. The others put figures side by side. */
export const REPORT_VIEWS = ["one", "branches", "previous", "lastYear"] as const
export type ReportView = (typeof REPORT_VIEWS)[number]

/** Longer than this and a report is hard to read and slow to print. */
export const MAX_REPORT_ROWS = 5000
