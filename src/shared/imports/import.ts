import type { Permission } from "../permissions"
import { toCsv } from "../csv"

/**
 * What can be brought in from a spreadsheet. The screen reads the file into cells, and the server
 * checks every row with the same rules as the forms.
 */
export const IMPORT_KINDS = [
  "customers",
  "vendors",
  "items",
  "openingStock",
  "openingBalances",
] as const
export type ImportKind = (typeof IMPORT_KINDS)[number]

/** A file with more rows is split, so that one check never holds the database for long. */
export const MAX_IMPORT_ROWS = 500

type Column = {
  key: string
  heading: string
  /** Other headings that are understood, as other programs write them. */
  also?: string[]
  required?: boolean
  example: string
}

const contactColumns = (who: string, example: string): Column[] => [
  { key: "name", heading: "Name", also: [who], required: true, example },
  { key: "gstin", heading: "GSTIN", also: ["GST number"], example: "" },
  { key: "state", heading: "State", example: "Tamil Nadu" },
  { key: "address", heading: "Address", example: "12 North Street, Salem 636001" },
  { key: "email", heading: "Email", example: "accounts@example.com" },
  { key: "phone", heading: "Phone", also: ["Mobile"], example: "9000000000" },
  { key: "termsDays", heading: "Days to pay", also: ["Credit days"], example: "30" },
]

export const IMPORTS: Record<
  ImportKind,
  { label: string; hint: string; right: Permission; columns: Column[] }
> = {
  customers: {
    label: "Customers",
    hint: "Who you sell to. A GSTIN fills in the state by itself.",
    right: "customer.add",
    columns: contactColumns("Customer name", "Lakshmi Stores"),
  },
  vendors: {
    label: "Vendors",
    hint: "Who you buy from. A GSTIN fills in the state by itself.",
    right: "vendor.add",
    columns: contactColumns("Vendor name", "Erode Mills"),
  },
  items: {
    label: "Items",
    hint: "What you sell and buy. Stock comes in with its own file afterwards.",
    right: "item.add",
    columns: [
      {
        key: "code",
        heading: "Code",
        also: ["SKU", "Item code"],
        required: true,
        example: "SAREE-01",
      },
      {
        key: "name",
        heading: "Name",
        also: ["Item name"],
        required: true,
        example: "Cotton saree",
      },
      { key: "kind", heading: "Goods or service", also: ["Type"], example: "goods" },
      { key: "unit", heading: "Unit", required: true, example: "pcs" },
      {
        key: "hsn",
        heading: "HSN or SAC",
        also: ["HSN", "SAC"],
        required: true,
        example: "5208",
      },
      {
        key: "gstRate",
        heading: "GST %",
        also: ["GST", "GST rate"],
        required: true,
        example: "5",
      },
      {
        key: "saleRate",
        heading: "Selling rate",
        also: ["Sale price"],
        example: "1450",
      },
      {
        key: "purchaseRate",
        heading: "Buying rate",
        also: ["Purchase price"],
        example: "900",
      },
      { key: "tracksStock", heading: "Count stock", example: "yes" },
      { key: "reorderLevel", heading: "Order again below", example: "10" },
      { key: "packUnit", heading: "Bigger unit", also: ["Pack unit"], example: "box" },
      { key: "packSize", heading: "How many in it", also: ["Pack size"], example: "12" },
      {
        key: "barcode",
        heading: "Barcode",
        also: ["EAN", "UPC"],
        example: "8901234567890",
      },
    ],
  },
  openingStock: {
    label: "Opening stock",
    hint: "What is on the shelves of one branch on the first day, with what it cost.",
    right: "adjustment.add",
    columns: [
      {
        key: "code",
        heading: "Code",
        also: ["SKU", "Item code"],
        required: true,
        example: "SAREE-01",
      },
      {
        key: "quantity",
        heading: "Quantity",
        also: ["Qty"],
        required: true,
        example: "25",
      },
      {
        key: "cost",
        heading: "Cost per unit",
        also: ["Rate", "Cost"],
        required: true,
        example: "900",
      },
      { key: "batch", heading: "Batch", also: ["Batch number", "Lot"], example: "" },
      {
        key: "expiresOn",
        heading: "Expires on",
        also: ["Expiry", "Expiry date"],
        example: "",
      },
    ],
  },
  openingBalances: {
    label: "Opening balances",
    hint: "The balances of your accounts on the first day, from your old trial balance. What customers owe and what you owe vendors come in as invoices and bills, not here.",
    right: "journal.add",
    columns: [
      {
        key: "account",
        heading: "Account",
        also: ["Account name", "Account code"],
        required: true,
        example: "Bank",
      },
      { key: "debit", heading: "Debit", example: "50000" },
      { key: "credit", heading: "Credit", example: "" },
    ],
  },
}

export const IMPORT_RIGHTS: Permission[] = IMPORT_KINDS.map((kind) => IMPORTS[kind].right)

/** An empty file with the right headings and one line to show how it is filled in. */
export const templateOf = (kind: ImportKind) =>
  toCsv(
    IMPORTS[kind].columns.map((column) => column.heading),
    [IMPORTS[kind].columns.map((column) => column.example)]
  )

const plain = (heading: string) => heading.toLowerCase().replace(/[^a-z0-9]/g, "")

export type ImportRow = {
  /** The line in the file, counting the headings as line 1. */
  line: number
  values: Record<string, string>
}

/** Finds each column by its heading. Columns nobody asked for are left out. */
export function readRows(
  kind: ImportKind,
  table: string[][]
): { rows: ImportRow[] } | { problem: string } {
  const [headings = [], ...lines] = table
  const found = IMPORTS[kind].columns.map((column) => {
    const names = [column.heading, ...(column.also ?? [])].map(plain)
    return { column, at: headings.findIndex((heading) => names.includes(plain(heading))) }
  })
  const missing = found.filter(({ column, at }) => column.required && at === -1)
  if (missing.length > 0)
    return {
      problem: `The first line needs these headings: ${missing.map(({ column }) => column.heading).join(", ")}.`,
    }
  if (lines.length === 0) return { problem: "There are no rows under the headings." }
  return {
    rows: lines.map((cells, index) => ({
      line: index + 2,
      values: Object.fromEntries(
        found.map(({ column, at }) => [column.key, (cells[at] ?? "").trim()])
      ),
    })),
  }
}

export const headingOf = (kind: ImportKind, key: string) =>
  IMPORTS[kind].columns.find((column) => column.key === key)?.heading ?? ""
