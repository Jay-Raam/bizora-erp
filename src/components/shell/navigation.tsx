import {
  BadgeIndianRupeeIcon,
  BoxesIcon,
  ChartNoAxesColumnIcon,
  CircleCheckBigIcon,
  HouseIcon,
  LandmarkIcon,
  MessageCircleIcon,
  ReceiptTextIcon,
  Settings2Icon,
  ShoppingCartIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"
import { IMPORT_RIGHTS } from "@/shared/imports/import"
import type { Permission } from "@/shared/permissions"
import { ALL_REPORTS, reportEntry } from "@/shared/reports/catalog"

type Link = {
  title: string
  /** Added to the workspace address. */
  path: string
  /** Shown to people with at least one of these rights. Everyone sees links without any. */
  rights?: Permission[]
  forOwner?: true
}
export type NavigationItem = Link & { icon: LucideIcon; children?: Link[] }

const REPORT_RIGHTS = [...new Set(ALL_REPORTS.map((id) => reportEntry(id).right))]

export const NAVIGATION: NavigationItem[] = [
  { title: "Home", icon: HouseIcon, path: "" },
  { title: "Approvals", icon: CircleCheckBigIcon, path: "/approvals" },
  { title: "Chat", icon: MessageCircleIcon, path: "/chat" },
  {
    title: "Sales",
    icon: ReceiptTextIcon,
    path: "/sales",
    children: [
      { title: "Counter", path: "/sales/counter", rights: ["receipt.add"] },
      { title: "Invoices", path: "/sales/invoices", rights: ["invoice.view"] },
      { title: "Quotes", path: "/sales/quotes", rights: ["quote.view"] },
      { title: "Sales orders", path: "/sales/orders", rights: ["salesOrder.view"] },
      {
        title: "Delivery challans",
        path: "/sales/challans",
        rights: ["deliveryChallan.view"],
      },
      {
        title: "Repeating invoices",
        path: "/sales/repeating",
        rights: ["invoice.view"],
      },
      { title: "Credit notes", path: "/sales/credit-notes", rights: ["creditNote.view"] },
      { title: "Receipts", path: "/sales/receipts", rights: ["receipt.view"] },
      {
        title: "Customers",
        path: "/sales/customers",
        rights: ["customer.view"],
      },
    ],
  },
  {
    title: "Purchases",
    icon: ShoppingCartIcon,
    path: "/purchases",
    children: [
      { title: "Bills", path: "/purchases/bills", rights: ["bill.view"] },
      {
        title: "Purchase orders",
        path: "/purchases/orders",
        rights: ["purchaseOrder.view"],
      },
      { title: "Repeating bills", path: "/purchases/repeating", rights: ["bill.view"] },
      { title: "Expenses", path: "/purchases/expenses", rights: ["expense.view"] },
      {
        title: "Goods receipts",
        path: "/purchases/receipts",
        rights: ["goodsReceipt.view"],
      },
      {
        title: "Debit notes",
        path: "/purchases/debit-notes",
        rights: ["debitNote.view"],
      },
      { title: "Payments", path: "/purchases/payments", rights: ["payment.view"] },
      {
        title: "Vendors",
        path: "/purchases/vendors",
        rights: ["vendor.view"],
      },
    ],
  },
  {
    title: "Stock",
    icon: BoxesIcon,
    path: "/stock",
    children: [
      { title: "Items", path: "/stock/items", rights: ["item.view"] },
      { title: "Batches", path: "/stock/batches", rights: ["item.view"] },
      { title: "Price lists", path: "/stock/price-lists", rights: ["item.view"] },
      { title: "Transfers", path: "/stock/transfers", rights: ["transfer.view"] },
      { title: "Corrections", path: "/stock/adjustments", rights: ["adjustment.view"] },
    ],
  },
  {
    title: "Accounting",
    icon: LandmarkIcon,
    path: "/accounting",
    children: [
      {
        title: "Chart of accounts",
        path: "/accounting/accounts",
        rights: ["account.view"],
      },
      { title: "Journals", path: "/accounting/journals", rights: ["journal.view"] },
      {
        title: "Trial balance",
        path: "/accounting/trial-balance",
        rights: ["trialBalance.view"],
      },
      { title: "Fixed assets", path: "/accounting/assets", rights: ["asset.view"] },
      { title: "Budgets", path: "/accounting/budgets", rights: ["budget.view"] },
      { title: "Closing", path: "/accounting/closing", rights: ["closing.view"] },
      { title: "Bank matching", path: "/accounting/bank", rights: ["bank.view"] },
    ],
  },
  {
    title: "GST",
    icon: BadgeIndianRupeeIcon,
    path: "/gst",
    children: [
      { title: "Returns", path: "/gst", rights: ["gstReturn.view"] },
      { title: "Match purchases", path: "/gst/matching", rights: ["gstMatching.view"] },
      { title: "TDS on bills", path: "/gst/tds", rights: ["tds.view"] },
    ],
  },
  {
    title: "People",
    icon: UsersIcon,
    path: "/people",
    children: [
      { title: "My work", path: "/people/me" },
      { title: "Employees", path: "/people/employees", rights: ["employee.view"] },
      { title: "Attendance", path: "/people/attendance", rights: ["attendance.view"] },
      { title: "Leave", path: "/people/leave", rights: ["leave.view"] },
      { title: "Payroll", path: "/people/payroll", rights: ["payroll.edit"] },
    ],
  },
  {
    title: "Reports",
    icon: ChartNoAxesColumnIcon,
    path: "/reports",
    rights: REPORT_RIGHTS,
  },
  {
    title: "Settings",
    icon: Settings2Icon,
    path: "/settings",
    children: [
      { title: "Organisation", path: "/settings/organisation" },
      {
        title: "Papers and logo",
        path: "/settings/papers",
        rights: ["papers.edit"],
      },
      { title: "Team", path: "/settings/team", rights: ["team.view"] },
      { title: "Roles", path: "/settings/roles", rights: ["role.view"] },
      {
        title: "Working time and leave",
        path: "/settings/people",
        rights: ["workingTime.edit"],
      },
      { title: "Payroll settings", path: "/settings/payroll", rights: ["paySetup.edit"] },
      {
        title: "Approval rules",
        path: "/settings/approval-rules",
        rights: ["approvalRule.view"],
      },
      { title: "Chat rules", path: "/settings/chat", forOwner: true },
      { title: "Import data", path: "/settings/import", rights: IMPORT_RIGHTS },
      { title: "Access keys", path: "/settings/access-keys", rights: ["apiKey.view"] },
      { title: "History", path: "/settings/history", rights: ["history.view"] },
    ],
  },
]

export type PageLink = Link & { icon: LucideIcon; section?: string }

/** Every page as one flat list, for the command menu and page titles. */
export const pagesOf = (navigation: NavigationItem[]): PageLink[] =>
  navigation.flatMap(({ children, ...item }): PageLink[] =>
    children
      ? children.map((child) => ({ ...child, icon: item.icon, section: item.title }))
      : [item]
  )
