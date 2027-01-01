import type { Paise } from "@/shared/money"
import type { Side } from "@/shared/trade/document-kinds"

/** An account by its job in the app, or by id for one a person chose. */
export type Posting = { account: SystemKey | { id: string }; debit: Paise; credit: Paise }

export type SystemKey =
  | "receivables"
  | "payables"
  | "sales"
  | "inventory"
  | "cost_of_goods"
  | "reverse_charge"
  /** Held back from vendors, and owed to the government. */
  | "tds_vendors"
  /** Goods that are in stock and not billed yet. */
  | "goods_received"
  /** Goods that have left and are not invoiced yet. */
  | "goods_delivered"
  | "stock_differences"
  | "between_branches"
  | "output_cgst"
  | "output_sgst"
  | "output_igst"
  | "input_cgst"
  | "input_sgst"
  | "input_igst"

type Facts = {
  side: Side
  reverseCharge: boolean
  /** False for a branch without a GSTIN, where the tax becomes part of the cost. */
  claimsTax: boolean
  total: Paise
  lines: {
    taxable: Paise
    cgst: Paise
    sgst: Paise
    igst: Paise
    /** What the goods had cost, for lines that move stock. */
    cost: Paise
    movesStock: boolean
    /** The goods moved before: with a goods receipt, or with a delivery challan. */
    received?: boolean
    accountId: string | null
  }[]
}

const debit = (account: Posting["account"], amount: Paise): Posting => ({
  account,
  debit: amount,
  credit: 0,
})
const credit = (account: Posting["account"], amount: Paise): Posting => ({
  account,
  debit: 0,
  credit: amount,
})

/**
 * What an invoice or a bill does to the books. A credit or debit note is the same with its sides
 * swapped, for the part that is taken back.
 */
export function postingsOf(facts: Facts): Posting[] {
  return join(facts.side === "sales" ? saleOf(facts) : purchaseOf(facts))
}

function saleOf({ total, lines }: Facts): Posting[] {
  return [
    debit("receivables", total),
    ...lines.flatMap((line) => [
      credit("sales", line.taxable),
      credit("output_cgst", line.cgst),
      credit("output_sgst", line.sgst),
      credit("output_igst", line.igst),
      ...(line.movesStock
        ? [
            debit("cost_of_goods", line.cost),
            credit(line.received ? "goods_delivered" : "inventory", line.cost),
          ]
        : []),
    ]),
  ]
}

function purchaseOf({ total, reverseCharge, claimsTax, lines }: Facts): Posting[] {
  return [
    credit("payables", total),
    ...lines.flatMap((line) => {
      const tax = line.cgst + line.sgst + line.igst
      return [
        debit(costAccount(line), line.taxable + (claimsTax ? 0 : tax)),
        ...(claimsTax
          ? [
              debit("input_cgst", line.cgst),
              debit("input_sgst", line.sgst),
              debit("input_igst", line.igst),
            ]
          : []),
        // The vendor does not charge this tax. We owe it to the government ourselves.
        ...(reverseCharge ? [credit("reverse_charge", tax)] : []),
      ]
    }),
  ]
}

/** Goods on the shelf, the account someone chose, or goods that were not counted. */
function costAccount(line: Facts["lines"][number]): Posting["account"] {
  if (line.received) return "goods_received"
  if (line.movesStock) return "inventory"
  return line.accountId ? { id: line.accountId } : "cost_of_goods"
}

export const swapSides = (postings: Posting[]): Posting[] =>
  postings.map((posting) => ({
    ...posting,
    debit: posting.credit,
    credit: posting.debit,
  }))

/** One line for each account and side, and none for nothing. */
function join(postings: Posting[]): Posting[] {
  const joined = new Map<string, Posting>()
  for (const posting of postings) {
    if (posting.debit === 0 && posting.credit === 0) continue
    const key = JSON.stringify([posting.account, posting.debit > 0])
    const known = joined.get(key)
    joined.set(key, {
      account: posting.account,
      debit: (known?.debit ?? 0) + posting.debit,
      credit: (known?.credit ?? 0) + posting.credit,
    })
  }
  return [...joined.values()]
}
