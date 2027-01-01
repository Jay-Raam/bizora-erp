import { z } from "zod"
import type { IsoDate } from "../dates"
import { MAX_AMOUNT, parseRupees } from "../money"
import { parsePercent } from "../typed-numbers"
import { METHODS } from "./depreciation"

const day = (message: string) =>
  z.iso
    .date(message)
    .refine((date) => date >= "1950-01-01" && date < "2100-01-01", message) as z.ZodType<
    IsoDate,
    string
  >
const money = z.number("Enter an amount.").int().min(0, "0 or more.").max(MAX_AMOUNT)

const fields = {
  name: z.string().trim().min(2, "Enter a name.").max(120, "Use 120 characters at most."),
  /** Such as a serial or registration number. */
  number: z.string().trim().max(60, "Use 60 characters at most."),
  note: z.string().trim().max(500, "Use 500 characters at most."),
  branchId: z.uuid("Choose a branch."),
  accountId: z.uuid("Choose an account."),
  usedFrom: day("Enter a date."),
  method: z.enum(METHODS),
}

export const assetSchema = z
  .object({
    ...fields,
    cost: money.min(1, "Enter what it cost."),
    residual: money,
    lifeMonths: z.number().int().min(1).max(1_200, "100 years at most.").nullable(),
    rate: z.number().int().min(1).max(10_000, "100% at most.").nullable(),
    opening: money,
    openingOn: day("Enter a date.").nullable(),
  })
  .superRefine((asset, context) => {
    const wrong = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    if (asset.method === "straight" && asset.lifeMonths === null)
      wrong("lifeMonths", "Enter its life in years.")
    if (asset.method === "reducing" && asset.rate === null)
      wrong("rate", "Enter a percentage.")
    if (asset.cost > 0 && asset.residual >= asset.cost)
      wrong("residual", "This must be less than the cost.")
    else if (asset.cost > 0 && asset.opening > asset.cost - asset.residual)
      wrong("opening", "This is more than can be written off.")
    if (asset.opening > 0 && asset.openingOn === null)
      wrong("openingOn", "Until when was this written off?")
    if (asset.openingOn !== null && asset.openingOn < asset.usedFrom)
      wrong("openingOn", "This is before it was in use.")
  })
  // What belongs to the other method is not kept.
  .transform((asset) => ({
    ...asset,
    lifeMonths: asset.method === "straight" ? asset.lifeMonths : null,
    rate: asset.method === "reducing" ? asset.rate : null,
  }))
export type AssetValues = z.output<typeof assetSchema>

/** Empty counts as nothing. Something that is no amount is refused below. */
const readAmount = (text: string) =>
  text.trim() === "" ? 0 : (parseRupees(text) ?? Number.NaN)

/** The form, with typed text and its life in years. It names everything that is wrong at once. */
export const assetFormSchema = z
  .object({
    name: z.string(),
    number: z.string(),
    note: z.string(),
    branchId: z.string(),
    accountId: z.string(),
    usedFrom: z.string(),
    method: z.enum(METHODS),
    cost: z.string(),
    residual: z.string(),
    life: z.string(),
    percent: z.string(),
    opening: z.string(),
    openingOn: z.string(),
  })
  .transform(({ life, percent, ...typed }, context) => {
    const years = /^\d{1,3}$/.test(life.trim()) ? Number(life) : 0
    const rate = parsePercent(percent) ?? 0
    const checked = assetSchema.safeParse({
      ...typed,
      cost: readAmount(typed.cost),
      residual: readAmount(typed.residual),
      opening: readAmount(typed.opening),
      openingOn: typed.openingOn || null,
      lifeMonths: years ? years * 12 : null,
      rate: rate || null,
    })
    if (checked.success) return checked.data
    const wrong = new Map<string, string>()
    if (typed.method === "straight" && !years)
      wrong.set("life", "Enter its life in years.")
    if (typed.method === "reducing" && !rate) wrong.set("percent", "Enter a percentage.")
    const names: Record<string, string> = { lifeMonths: "life", rate: "percent" }
    for (const { path, message } of checked.error.issues) {
      const box = names[String(path[0])] ?? String(path[0])
      if (!wrong.has(box)) wrong.set(box, message)
    }
    for (const [box, message] of wrong)
      context.addIssue({ code: "custom", path: [box], message })
    return z.NEVER
  })
export type AssetFormInput = z.input<typeof assetFormSchema>

/** How it left: thrown away, sold with an invoice, or sold for money without one. */
export const LEAVING = ["scrapped", "invoiced", "money"] as const
export const leavingSchema = z
  .object({
    date: day("Enter a date."),
    how: z.enum(LEAVING),
    price: money,
    accountId: z.uuid("Choose an account.").nullable(),
  })
  .superRefine(({ how, price, accountId }, context) => {
    const wrong = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    if (how !== "scrapped" && price === 0) wrong("price", "Enter the price.")
    if (how === "money" && !accountId) wrong("accountId", "Choose an account.")
  })
  .transform((values) => (values.how === "scrapped" ? { ...values, price: 0 } : values))
export type LeavingValues = z.output<typeof leavingSchema>

export const monthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month.")
