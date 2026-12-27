import { z } from "zod"

export const ACCOUNT_TYPE_LABELS = {
  asset: "Assets",
  liability: "Liabilities",
  equity: "Equity",
  income: "Income",
  expense: "Expenses",
} as const

export type AccountTypeName = keyof typeof ACCOUNT_TYPE_LABELS
export const ACCOUNT_TYPE_NAMES = Object.keys(ACCOUNT_TYPE_LABELS) as AccountTypeName[]

/** Where money that moves against an account shows in the cash flow. */
export const CASH_FLOW_LABELS = {
  operating: "Everyday business",
  investing: "Investments, such as machines",
  financing: "Owners and loans",
} as const
type CashFlowName = keyof typeof CASH_FLOW_LABELS
const CASH_FLOW_NAMES = Object.keys(CASH_FLOW_LABELS) as [CashFlowName, ...CashFlowName[]]

const accountFields = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{2,12}$/, "Use 2 to 12 letters, numbers or dashes."),
  name: z
    .string()
    .trim()
    .min(2, "Enter the account name.")
    .max(80, "Use 80 characters at most."),
  type: z.enum(ACCOUNT_TYPE_NAMES, "Choose a type."),
  description: z.string().trim().max(200, "Use 200 characters at most."),
  /** A bank or cash account. */
  holdsMoney: z.boolean(),
  cashFlow: z.enum(CASH_FLOW_NAMES),
})

/** What can still change later. */
export const accountDetailsSchema = accountFields.pick({
  name: true,
  description: true,
  cashFlow: true,
})

export const accountSchema = accountFields.refine(
  (account) => !account.holdsMoney || account.type === "asset",
  {
    path: ["holdsMoney"],
    message: "Only an asset can be a bank or cash account.",
  }
)

export type AccountValues = z.infer<typeof accountSchema>

/** Assets and expenses grow on the debit side, the others on the credit side. */
export function growsWithDebit(type: AccountTypeName): boolean {
  return type === "asset" || type === "expense"
}
