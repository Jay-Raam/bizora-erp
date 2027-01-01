import type { ApprovalKind } from "./approvals/approval.schema"

/**
 * Every right the API protects, one for each page and action, such as "invoice.add". An action that
 * a page does not have is left out here, and shown as a dash in the table of a role.
 */

export const ACTIONS = ["view", "add", "edit", "delete", "history", "approve"] as const
export type Action = (typeof ACTIONS)[number]
export const ACTION_LABELS: Record<Action, string> = {
  view: "View",
  add: "Add",
  edit: "Edit",
  delete: "Delete",
  history: "History",
  approve: "Approval",
}

type Page = {
  menu: string
  label: string
  /** Where it is in the app. Empty when it is part of another page. */
  path: string
  /** What each action means here, for the tooltip in the table and for messages. */
  actions: Partial<Record<Action, string>>
  /** These count only when the role covers all branches. */
  whole?: readonly Action[]
}

export const PAGES = {
  invoice: {
    menu: "Sales",
    label: "Invoices",
    path: "/sales/invoices",
    actions: {
      view: "See invoices",
      add: "Write and issue invoices",
      edit: "Change drafts",
      delete: "Discard drafts and cancel invoices",
      history: "See who did what with an invoice",
      approve: "Approve invoices",
    },
  },
  quote: {
    menu: "Sales",
    label: "Quotes",
    path: "/sales/quotes",
    actions: {
      view: "See quotes",
      add: "Write and issue quotes",
      edit: "Change drafts",
      delete: "Discard, close and cancel quotes",
      history: "See who did what with a quote",
    },
  },
  salesOrder: {
    menu: "Sales",
    label: "Sales orders",
    path: "/sales/orders",
    actions: {
      view: "See sales orders",
      add: "Write and issue sales orders",
      edit: "Change drafts",
      delete: "Discard, close and cancel sales orders",
      history: "See who did what with a sales order",
    },
  },
  deliveryChallan: {
    menu: "Sales",
    label: "Delivery challans",
    path: "/sales/challans",
    actions: {
      view: "See delivery challans",
      add: "Write and issue delivery challans, which sends goods out",
      edit: "Change drafts",
      delete: "Discard drafts, and take the goods back in",
      history: "See who did what with a delivery challan",
    },
  },
  creditNote: {
    menu: "Sales",
    label: "Credit notes",
    path: "/sales/credit-notes",
    actions: {
      view: "See credit notes",
      add: "Write credit notes",
      delete: "Discard and cancel credit notes",
      history: "See who did what with a credit note",
      approve: "Approve credit notes",
    },
  },
  receipt: {
    menu: "Sales",
    label: "Receipts",
    path: "/sales/receipts",
    actions: {
      view: "See money received",
      add: "Record money received",
      delete: "Cancel receipts",
    },
  },
  customer: {
    menu: "Sales",
    label: "Customers",
    path: "/sales/customers",
    actions: {
      view: "See customers",
      add: "Add customers",
      edit: "Change customers",
      delete: "Close customers",
      history: "See who changed a customer",
    },
  },
  bill: {
    menu: "Purchases",
    label: "Bills",
    path: "/purchases/bills",
    actions: {
      view: "See bills, and what goods cost",
      add: "Enter bills",
      edit: "Change drafts",
      delete: "Discard drafts and cancel bills",
      history: "See who did what with a bill",
      approve: "Approve bills",
    },
  },
  purchaseOrder: {
    menu: "Purchases",
    label: "Purchase orders",
    path: "/purchases/orders",
    actions: {
      view: "See purchase orders",
      add: "Write and issue purchase orders",
      edit: "Change drafts",
      delete: "Discard, close and cancel orders",
      history: "See who did what with an order",
      approve: "Approve purchase orders",
    },
  },
  expense: {
    menu: "Purchases",
    label: "Expenses",
    path: "/purchases/expenses",
    actions: {
      view: "See expenses and claims",
      add: "Record money spent",
      edit: "Pay approved claims",
      delete: "Cancel expenses",
      history: "See who did what with an expense",
      approve: "Approve expenses and claims",
    },
  },
  goodsReceipt: {
    menu: "Purchases",
    label: "Goods receipts",
    path: "/purchases/receipts",
    actions: {
      view: "See goods receipts",
      add: "Receive goods into stock",
      edit: "Change drafts",
      delete: "Discard and cancel goods receipts",
      history: "See who did what with a goods receipt",
    },
  },
  debitNote: {
    menu: "Purchases",
    label: "Debit notes",
    path: "/purchases/debit-notes",
    actions: {
      view: "See debit notes",
      add: "Write debit notes",
      delete: "Discard and cancel debit notes",
      history: "See who did what with a debit note",
      approve: "Approve debit notes",
    },
  },
  payment: {
    menu: "Purchases",
    label: "Payments",
    path: "/purchases/payments",
    actions: {
      view: "See payments to vendors",
      add: "Pay vendors",
      delete: "Cancel payments",
      approve: "Approve payments",
    },
  },
  vendor: {
    menu: "Purchases",
    label: "Vendors",
    path: "/purchases/vendors",
    actions: {
      view: "See vendors",
      add: "Add vendors",
      edit: "Change vendors",
      delete: "Close vendors",
      history: "See who changed a vendor",
    },
  },
  signature: {
    menu: "Sales",
    label: "Signature on papers",
    path: "",
    actions: { add: "Put the company's signature on papers" },
  },
  item: {
    menu: "Stock",
    label: "Items",
    path: "/stock/items",
    actions: {
      view: "See items and stock",
      add: "Add items",
      edit: "Change items",
      delete: "Close items",
      history: "See who changed an item",
    },
  },
  transfer: {
    menu: "Stock",
    label: "Transfers",
    path: "/stock/transfers",
    actions: {
      view: "See transfers",
      add: "Send goods to another branch",
      edit: "Receive goods from another branch",
      delete: "Cancel transfers",
      history: "See who did what with a transfer",
    },
  },
  adjustment: {
    menu: "Stock",
    label: "Corrections",
    path: "/stock/adjustments",
    actions: {
      view: "See stock corrections",
      add: "Correct stock",
      approve: "Approve stock corrections",
    },
  },
  account: {
    menu: "Accounting",
    label: "Chart of accounts",
    path: "/accounting/accounts",
    actions: {
      view: "See accounts and their entries",
      add: "Add accounts",
      edit: "Change accounts",
      delete: "Close accounts",
    },
  },
  journal: {
    menu: "Accounting",
    label: "Journals",
    path: "/accounting/journals",
    actions: {
      view: "See journals",
      add: "Write and post journals",
      edit: "Change drafts",
      delete: "Discard drafts and reverse journals",
      history: "See who did what with a journal",
      approve: "Approve journals",
    },
  },
  trialBalance: {
    menu: "Accounting",
    label: "Trial balance",
    path: "/accounting/trial-balance",
    actions: { view: "See the trial balance" },
  },
  asset: {
    menu: "Accounting",
    label: "Fixed assets",
    path: "/accounting/assets",
    actions: {
      view: "See machines, vehicles and other assets",
      add: "Add assets",
      edit: "Change assets, book depreciation, sell or throw them away",
      delete: "Undo depreciation and bring assets back",
      history: "See who did what with an asset",
    },
  },
  budget: {
    menu: "Accounting",
    label: "Budgets",
    path: "/accounting/budgets",
    actions: {
      view: "See budgets",
      edit: "Set budgets",
    },
  },
  closing: {
    menu: "Accounting",
    label: "Closing",
    path: "/accounting/closing",
    actions: {
      view: "See which months are closed",
      add: "Close the books",
      edit: "Open closed books again",
      approve: "Approve opening closed books",
    },
    whole: ["add", "edit"],
  },
  bank: {
    menu: "Accounting",
    label: "Bank matching",
    path: "/accounting/bank",
    actions: {
      view: "See bank statements beside the books",
      add: "Load bank statements",
      edit: "Match bank lines with the books",
      delete: "Remove bank statements",
    },
    whole: ["view", "add", "edit", "delete"],
  },
  moneyAhead: {
    menu: "Accounting",
    label: "Money ahead, on the home page",
    path: "",
    actions: { view: "See the bank balance and what is due" },
  },
  tds: {
    menu: "GST",
    label: "TDS on bills",
    path: "/gst/tds",
    actions: {
      view: "See the tax held back from vendors",
      add: "Record that it was paid to the government",
      delete: "Cancel such a payment",
    },
    whole: ["view", "add", "delete"],
  },
  gstReturn: {
    menu: "GST",
    label: "Returns",
    path: "/gst",
    actions: { view: "See GST returns", edit: "Mark GST returns as filed" },
    whole: ["view", "edit"],
  },
  gstMatching: {
    menu: "GST",
    label: "Match purchases",
    path: "/gst/matching",
    actions: { view: "Compare purchases with GSTR-2B", add: "Load GSTR-2B files" },
    whole: ["view", "add"],
  },
  employee: {
    menu: "People",
    label: "Employees",
    path: "/people/employees",
    actions: {
      view: "See employees",
      add: "Add employees",
      edit: "Change and move employees, and see private details",
      delete: "Note that an employee leaves",
      history: "See who changed an employee",
    },
  },
  employeeFile: {
    menu: "People",
    label: "Files of employees",
    path: "",
    actions: {
      view: "See papers such as identity cards and contracts",
      add: "Add papers",
      delete: "Remove papers",
    },
  },
  attendance: {
    menu: "People",
    label: "Attendance",
    path: "/people/attendance",
    actions: {
      view: "See attendance",
      add: "Load check-ins from a device",
      edit: "Correct attendance and change shifts",
      approve: "Approve corrections of attendance",
    },
  },
  attendanceMonth: {
    menu: "People",
    label: "Closing a month of attendance",
    path: "",
    actions: {
      add: "Close a month of attendance",
      edit: "Open a closed month again",
    },
    whole: ["add", "edit"],
  },
  leave: {
    menu: "People",
    label: "Leave",
    path: "/people/leave",
    actions: {
      view: "See leave and balances",
      add: "Enter leave for others",
      delete: "Cancel leave of others",
      approve: "Approve leave",
    },
  },
  salary: {
    menu: "People",
    label: "Salaries",
    path: "",
    actions: {
      view: "See salaries and payslips",
      edit: "Change salaries, loans, bank and tax details",
      approve: "Approve salaries",
    },
  },
  payroll: {
    menu: "People",
    label: "Payroll",
    path: "/people/payroll",
    actions: {
      edit: "Run payroll and record that salaries were paid",
      history: "See who did what with a payroll",
      approve: "Approve payrolls",
    },
    whole: ["edit"],
  },
  financeReport: {
    menu: "Reports",
    label: "Finance",
    path: "/reports",
    actions: { view: "See profit, balance sheet, cash flow and ledgers" },
  },
  salesReport: {
    menu: "Reports",
    label: "Sales",
    path: "",
    actions: { view: "See reports about sales" },
  },
  purchaseReport: {
    menu: "Reports",
    label: "Purchases",
    path: "",
    actions: { view: "See reports about purchases" },
  },
  stockReport: {
    menu: "Reports",
    label: "Stock",
    path: "",
    actions: { view: "See reports about stock" },
  },
  peopleReport: {
    menu: "Reports",
    label: "People",
    path: "",
    actions: { view: "See reports about people" },
  },
  attendanceReport: {
    menu: "Reports",
    label: "Attendance and leave",
    path: "",
    actions: { view: "See reports about attendance and leave" },
  },
  payReport: {
    menu: "Reports",
    label: "Payroll",
    path: "",
    actions: { view: "See reports about pay" },
  },
  export: {
    menu: "Reports",
    label: "Taking data out",
    path: "",
    actions: { view: "Export lists and reports as CSV or PDF" },
  },
  organisation: {
    menu: "Settings",
    label: "Organisation",
    path: "/settings/organisation",
    actions: {
      view: "See contacts, directors and tax numbers",
      edit: "Change organisation details and security",
    },
    whole: ["edit"],
  },
  branch: {
    menu: "Settings",
    label: "Branches, units and locations",
    path: "",
    actions: {
      add: "Add branches, units and locations",
      edit: "Change branches, units and locations",
      delete: "Close branches, units and locations",
    },
    whole: ["add", "edit", "delete"],
  },
  papers: {
    menu: "Settings",
    label: "Papers and logo",
    path: "/settings/papers",
    actions: { edit: "Change logo, signature, payment details and terms" },
    whole: ["edit"],
  },
  team: {
    menu: "Settings",
    label: "Team",
    path: "/settings/team",
    actions: {
      view: "See the team",
      add: "Invite people",
      edit: "Give and take roles",
      delete: "Remove people",
    },
  },
  role: {
    menu: "Settings",
    label: "Roles",
    path: "/settings/roles",
    actions: {
      view: "See roles",
      add: "Create roles",
      edit: "Change roles, and switch them on and off",
      delete: "Delete roles",
      history: "See who changed a role",
    },
    whole: ["add", "edit", "delete", "history"],
  },
  workingTime: {
    menu: "Settings",
    label: "Working time and leave",
    path: "/settings/people",
    actions: { edit: "Change shifts, holidays, leave types and departments" },
    whole: ["edit"],
  },
  paySetup: {
    menu: "Settings",
    label: "Payroll settings",
    path: "/settings/payroll",
    actions: { edit: "Change payroll settings and rates set by law" },
    whole: ["edit"],
  },
  approvalRule: {
    menu: "Settings",
    label: "Approval rules",
    path: "/settings/approval-rules",
    actions: {
      view: "See approval rules",
      add: "Add approval rules",
      edit: "Change and move approval rules",
      delete: "Delete approval rules",
    },
    whole: ["view", "add", "edit", "delete"],
  },
  apiKey: {
    menu: "Settings",
    label: "Access keys",
    path: "/settings/access-keys",
    actions: {
      view: "See the keys other software uses",
      add: "Make keys",
      delete: "Switch keys off",
    },
    whole: ["view", "add", "delete"],
  },
  history: {
    menu: "Settings",
    label: "History of everything",
    path: "/settings/history",
    actions: { view: "See the history of all actions" },
  },
} as const satisfies Record<string, Page>

export type PageKey = keyof typeof PAGES
export type Permission = {
  [Key in PageKey]: `${Key}.${keyof (typeof PAGES)[Key]["actions"] & string}`
}[PageKey]

export const ALL_PAGES = Object.keys(PAGES) as PageKey[]
export const MENUS = [...new Set(ALL_PAGES.map((page) => PAGES[page].menu))]
export const pageOf = (key: PageKey): Page => PAGES[key]

/** The right for one box of the table, or nothing when the page has no such action. */
export const rightFor = (page: PageKey, action: Action): Permission | undefined =>
  pageOf(page).actions[action] ? (`${page}.${action}` as Permission) : undefined

type Facts = { page: PageKey; action: Action; label: string; wholeOrganisation: boolean }

export const PERMISSIONS = Object.fromEntries(
  ALL_PAGES.flatMap((page) =>
    ACTIONS.flatMap((action): [string, Facts][] => {
      const { actions, whole } = pageOf(page)
      const label = actions[action]
      if (!label) return []
      const wholeOrganisation = whole?.includes(action) ?? false
      return [[`${page}.${action}`, { page, action, label, wholeOrganisation }]]
    })
  )
) as Record<Permission, Facts>

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[]

export function isPermission(value: string): value is Permission {
  return Object.hasOwn(PERMISSIONS, value)
}

/** Every right with this action, such as every "approve". */
export const allWith = (action: Action): Permission[] =>
  ALL_PERMISSIONS.filter((right) => PERMISSIONS[right].action === action)

/** The right to approve each kind of request. Opening closed books belongs to closing. */
export const approvalRight = (kind: ApprovalKind): Permission =>
  kind === "reopening" ? "closing.approve" : `${kind}.approve`

/** The right to see the history of one record, by the kind of record it is. */
const HISTORY_RIGHTS: Record<string, Permission[]> = {
  ...Object.fromEntries(
    ALL_PAGES.flatMap((page) => {
      const right = rightFor(page, "history")
      return right ? [[page, [right]]] : []
    })
  ),
  contact: ["customer.history", "vendor.history"],
  priceList: ["item.history"],
}
export const historyRights = (entityType: string): Permission[] =>
  HISTORY_RIGHTS[entityType] ?? []

/** The pages that stay open while a new organisation is being set up. */
const SETUP_PAGES: PageKey[] = [
  "organisation",
  "branch",
  "papers",
  "team",
  "role",
  "workingTime",
  "employee",
  "approvalRule",
  "history",
]
export const isSetupRight = (right: Permission) =>
  SETUP_PAGES.includes(PERMISSIONS[right].page)

/** Whoever may change something has to see it too. */
export function withView(chosen: Permission[]): Permission[] {
  const views = chosen.flatMap((right) => rightFor(PERMISSIONS[right].page, "view") ?? [])
  return ALL_PERMISSIONS.filter(
    (right) => chosen.includes(right) || views.includes(right)
  )
}

/** The pages with an address of their own that somebody with these rights can open. */
export const startPagesFor = (chosen: Permission[]): { path: string; label: string }[] =>
  ALL_PAGES.flatMap((key) => {
    const { path, menu, label } = pageOf(key)
    // A few pages have no "view", because only people who may change them see them.
    const opens = rightFor(key, "view") ?? rightFor(key, "edit")
    return path !== "" && opens && chosen.includes(opens)
      ? [{ path, label: `${menu}, ${label}` }]
      : []
  })

/** All actions of these pages, or only the ones named. */
const on = (pages: PageKey[], actions: readonly Action[] = ACTIONS): Permission[] =>
  pages.flatMap((page) => actions.flatMap((action) => rightFor(page, action) ?? []))

const WRITE = ["view", "add", "edit", "delete"] as const
const SALES: PageKey[] = [
  "invoice",
  "quote",
  "salesOrder",
  "deliveryChallan",
  "creditNote",
]
const PURCHASES: PageKey[] = ["bill", "purchaseOrder", "goodsReceipt", "debitNote"]
const CONTACTS: PageKey[] = ["customer", "vendor"]

type StarterRole = {
  name: string
  description: string
  permissions: Permission[]
  requiresMfa: boolean
}

/** Given to every new organisation, which can then change them or add its own. */
export const STARTER_ROLES: StarterRole[] = [
  {
    name: "Admin",
    description: "Runs the organisation's settings, team and all records",
    permissions: ALL_PERMISSIONS,
    requiresMfa: true,
  },
  {
    name: "Accountant",
    description: "Keeps the books and sees salaries",
    permissions: [
      ...on([...SALES, "receipt", ...PURCHASES, "payment", ...CONTACTS], WRITE),
      ...on(
        ["item", "adjustment", "account", "journal", "asset", "closing", "bank"],
        WRITE
      ),
      ...on(["expense"], WRITE),
      ...on(["budget"], ["view", "edit"]),
      ...on(["trialBalance", "moneyAhead", "gstReturn", "gstMatching", "tds"]),
      ...on(["financeReport", "salesReport", "purchaseReport", "stockReport"]),
      ...on(["peopleReport", "payReport", "export"]),
      ...on(["employee", "salary", "transfer"], ["view"]),
    ],
    requiresMfa: true,
  },
  {
    name: "Branch manager",
    description: "Runs a branch and approves requests",
    permissions: [
      ...on([...SALES, "receipt", ...PURCHASES, ...CONTACTS], WRITE),
      ...on(["adjustment", "transfer", "attendance", "leave", "employee"], WRITE),
      ...on(["expense"], ["view", "add"]),
      ...on(["budget"], ["view"]),
      ...on(
        ["payment", "item", "account", "journal", "asset", "closing", "team", "role"],
        ["view"]
      ),
      ...on(["trialBalance", "moneyAhead", "financeReport", "salesReport"]),
      ...on(["purchaseReport", "stockReport", "peopleReport", "attendanceReport"]),
      ...on(["export"]),
      ...allWith("approve"),
    ],
    requiresMfa: false,
  },
  {
    name: "Sales",
    description: "Creates invoices",
    permissions: [
      ...on([...SALES, ...CONTACTS], WRITE),
      ...on(["receipt", "item", "transfer", "adjustment"], ["view"]),
      ...on(["salesReport", "stockReport"]),
    ],
    requiresMfa: false,
  },
  {
    name: "Purchasing",
    description: "Orders from vendors and enters bills",
    permissions: [
      ...on([...PURCHASES, ...CONTACTS, "transfer"], WRITE),
      ...on(["payment", "item", "adjustment"], ["view"]),
      ...on(["purchaseReport", "stockReport"]),
    ],
    requiresMfa: false,
  },
  {
    name: "HR",
    description: "Looks after employee records",
    permissions: [
      ...on(["attendance", "leave", "employee", "employeeFile"], WRITE),
      ...on([
        "attendanceMonth",
        "workingTime",
        "peopleReport",
        "attendanceReport",
        "export",
      ]),
    ],
    requiresMfa: false,
  },
  {
    name: "Payroll",
    description: "Works with salaries",
    permissions: [
      ...on(["attendance", "leave", "salary"], WRITE),
      ...on(["attendanceMonth", "paySetup", "peopleReport", "attendanceReport"]),
      ...on(["payReport", "export"]),
      "payroll.edit",
      "employee.view",
    ],
    requiresMfa: true,
  },
  {
    name: "Employee",
    description: "Checks in, asks for leave and sees their own details",
    permissions: [],
    requiresMfa: false,
  },
  {
    name: "Auditor",
    description: "Reads records and history",
    permissions: [
      ...on([...SALES, "receipt", ...PURCHASES, "payment", ...CONTACTS], ["view"]),
      ...on(["expense"], ["view"]),
      ...on(
        ["item", "transfer", "adjustment", "account", "journal", "closing"],
        ["view"]
      ),
      ...on(["trialBalance", "moneyAhead", "bank", "employee", "team", "role"], ["view"]),
      ...on(["gstReturn", "gstMatching", "tds"], ["view"]),
      ...on(["financeReport", "salesReport", "purchaseReport", "stockReport"]),
      ...on(["peopleReport", "export", "history"]),
      ...allWith("history"),
    ],
    requiresMfa: false,
  },
  {
    name: "Viewer",
    description: "Looks, but cannot change anything",
    permissions: [
      ...on([...SALES, "receipt", ...PURCHASES, "payment", ...CONTACTS], ["view"]),
      ...on(["expense"], ["view"]),
      ...on(["item", "transfer", "adjustment", "employee"], ["view"]),
      ...on(["salesReport", "purchaseReport", "stockReport", "peopleReport"]),
    ],
    requiresMfa: false,
  },
]
