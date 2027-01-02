import { z } from "zod"
import { addAmounts, lineAmounts } from "../gst"
import { MAX_AMOUNT, type BasisPoints, type Paise, type Thousandths } from "../money"

/** The name on the invoice of somebody who gives none. */
export const WALK_IN = "Walk-in customer"

/** How a customer pays at the counter. */
export const PAY_MODES = ["cash", "upi", "card"] as const
export type PayMode = (typeof PAY_MODES)[number]
export const PAY_MODE_LABELS: Record<PayMode, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
}

const RUPEE: Paise = 100

/** Nobody has paise in the drawer, so cash is rounded to the nearest rupee, and never to nothing. */
export const payableOf = (total: Paise, mode: PayMode): Paise =>
  mode === "cash" && total > 0
    ? Math.max(Math.round(total / RUPEE) * RUPEE, RUPEE)
    : total

export type CounterLine = {
  quantity: Thousandths
  /** Before GST, as everywhere. */
  rate: Paise
  gstRate: BasisPoints
}

/** Goods are handed over in the shop, so the sale is always within its state. */
export function counterTotals(
  lines: CounterLine[],
  discount: BasisPoints,
  hasGst: boolean
) {
  const amounts = lines.map((line) => {
    const one = lineAmounts(
      { ...line, discount, gstRate: hasGst ? line.gstRate : 0 },
      false
    )
    return { ...one, total: one.taxable + one.cgst + one.sgst }
  })
  const { taxable, cgst, sgst, tax } = addAmounts(amounts)
  return {
    lines: amounts.map((one) => one.total),
    taxable,
    cgst,
    sgst,
    total: taxable + tax,
  }
}

/** Notes that people pay with. Offered when they are enough, the smallest first. */
export function likelyCash(payable: Paise): Paise[] {
  const up = (step: Paise) => Math.ceil(payable / step) * step
  const sizes = [10, 50, 100, 200, 500, 2_000].map((rupees) => up(rupees * RUPEE))
  return [...new Set([payable, ...sizes])].toSorted((a, b) => a - b).slice(0, 5)
}

export const counterSaleSchema = z
  .object({
    /** Made by the screen once for each customer, so that pressing twice sells once. */
    id: z.uuid(),
    branchId: z.uuid("Choose a branch."),
    /** Empty for somebody who just walked in. */
    contactId: z.uuid().nullable(),
    lines: z
      .array(
        z.object({
          itemId: z.uuid(),
          quantity: z.number().int().min(1, "Must be above 0."),
          rate: z.number().int().min(0).max(MAX_AMOUNT),
        })
      )
      .min(1, "Scan something first.")
      .max(100, "100 lines at most."),
    discount: z.number().int().min(0).max(10_000, "100% at most."),
    mode: z.enum(PAY_MODES),
    accountId: z.uuid("Choose where the money goes."),
    /** What the screen asked for. Another price on the server must not surprise anybody. */
    payable: z.number().int().min(1).max(MAX_AMOUNT),
    /** Only for cash. */
    given: z.number().int().min(0).max(MAX_AMOUNT).nullable(),
  })
  .refine(
    ({ mode, given, payable }) => mode !== "cash" || given === null || given >= payable,
    {
      path: ["given"],
      message: "This is less than the customer has to pay.",
    }
  )
export type CounterSaleValues = z.infer<typeof counterSaleSchema>
