import { formatRate } from "@/shared/gst"
import { ALL_TDS_KINDS, TDS_KINDS } from "@/shared/tds"
import {
  ALL_DOCUMENT_KINDS,
  DOCUMENT_KINDS,
  type DocumentKind,
  type Side,
} from "@/shared/trade/document-kinds"

/** The kind of document behind a page address, such as "sales" and "invoices". */
export function kindAt(side: Side, slug: string): DocumentKind | undefined {
  return ALL_DOCUMENT_KINDS.find(
    (kind) => DOCUMENT_KINDS[kind].path === `/${side}/${slug}`
  )
}

/** The page of rights for the other party of each side. */
export const CONTACT_PAGE = { sales: "customer", purchases: "vendor" } as const

/** The payments that go with each side. */
export const PAYMENTS = {
  sales: {
    page: "receipt",
    kind: "received",
    label: "Receipt",
    plural: "Receipts",
    path: "/sales/receipts",
  },
  purchases: {
    page: "payment",
    kind: "paid",
    label: "Payment",
    plural: "Payments",
    path: "/purchases/payments",
  },
} as const

/** For a vendor and for each of their bills. */
export const TDS_OPTIONS = [
  { value: "none", label: "No TDS" },
  ...ALL_TDS_KINDS.map((kind) => ({
    value: kind as string,
    label: `${TDS_KINDS[kind].label}, ${formatRate(TDS_KINDS[kind].rate)}`,
  })),
]
