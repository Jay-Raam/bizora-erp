/** Everything that differs between the kinds of trade documents, in one place. */
export const DOCUMENT_KINDS = {
  quote: {
    label: "Quote",
    plural: "Quotes",
    side: "sales",
    path: "/sales/quotes",
    posts: false,
    becomes: ["invoice", "salesOrder"],
    series: "Q",
  },
  salesOrder: {
    label: "Sales order",
    plural: "Sales orders",
    side: "sales",
    path: "/sales/orders",
    posts: false,
    becomes: ["invoice", "deliveryChallan"],
    series: "S",
  },
  /** Goods that leave before their invoice. They go out of stock, and nothing is owed yet. */
  deliveryChallan: {
    label: "Delivery challan",
    plural: "Delivery challans",
    side: "sales",
    path: "/sales/challans",
    posts: false,
    becomes: ["invoice"],
    series: "DC",
  },
  invoice: {
    label: "Invoice",
    plural: "Invoices",
    side: "sales",
    path: "/sales/invoices",
    posts: true,
    becomes: [],
    series: "",
  },
  creditNote: {
    label: "Credit note",
    plural: "Credit notes",
    side: "sales",
    path: "/sales/credit-notes",
    posts: true,
    becomes: [],
    series: "C",
  },
  purchaseOrder: {
    label: "Purchase order",
    plural: "Purchase orders",
    side: "purchases",
    path: "/purchases/orders",
    posts: false,
    becomes: ["goodsReceipt", "bill"],
    series: "P",
  },
  /** Goods that arrived before their bill. They come into stock, and nothing is owed yet. */
  goodsReceipt: {
    label: "Goods receipt",
    plural: "Goods receipts",
    side: "purchases",
    path: "/purchases/receipts",
    posts: false,
    becomes: ["bill"],
    series: "R",
  },
  bill: {
    label: "Bill",
    plural: "Bills",
    side: "purchases",
    path: "/purchases/bills",
    posts: true,
    becomes: [],
    series: "B",
  },
  debitNote: {
    label: "Debit note",
    plural: "Debit notes",
    side: "purchases",
    path: "/purchases/debit-notes",
    posts: true,
    becomes: [],
    series: "D",
  },
} as const

export type DocumentKind = keyof typeof DOCUMENT_KINDS
export type Side = "sales" | "purchases"
export const ALL_DOCUMENT_KINDS = Object.keys(DOCUMENT_KINDS) as DocumentKind[]

/** These change the stock and the books, and nobody owes anything for them yet. */
export const movesGoods = (kind: DocumentKind) =>
  kind === "goodsReceipt" || kind === "deliveryChallan"

/** Notes reduce an invoice or a bill that is already posted. */
export const isNote = (kind: DocumentKind) =>
  kind === "creditNote" || kind === "debitNote"

/** The words for the other party of a document. */
export const PARTY = {
  sales: { one: "Customer", many: "Customers", path: "/sales/customers" },
  purchases: { one: "Vendor", many: "Vendors", path: "/purchases/vendors" },
} as const

export const UNITS = [
  "pcs",
  "m",
  "kg",
  "g",
  "l",
  "box",
  "pack",
  "carton",
  "bag",
  "bundle",
  "bottle",
  "roll",
  "dozen",
  "pair",
  "set",
  "hrs",
  "days",
] as const
