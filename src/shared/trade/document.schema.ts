import { z } from "zod"
import { addDays, todayInIndia } from "../dates"
import { PARTY_STATES } from "../india"
import { MAX_AMOUNT } from "../money"
import { ALL_TDS_KINDS } from "../tds"
import {
  amountText,
  optionalQuantityText,
  percentText,
  quantityText,
} from "../typed-numbers"
import { batchFields, batchFormFields, batchNumber } from "./batch"

const MAX_LINES = 100
const day = z.iso.date("Choose a date.")
/** Nothing is dated further ahead than this, which catches a wrong year. */
export const tradeDate = day.refine(
  (date) => date <= addDays(todayInIndia(), 31),
  "Use a date within the next month."
)

const lineSchema = z
  .object({
    itemId: z.uuid().nullable(),
    /** The cost account of a line with no item. Only on orders and bills. */
    accountId: z.uuid().nullable(),
    description: z.string().trim().max(300, "Use 300 characters at most."),
    hsn: z.string().trim().max(8),
    quantity: z.number("Enter a quantity.").int().min(1, "Must be above 0."),
    /** The bigger unit of the item. Left out or empty for the one it is counted in. */
    unit: z.string().trim().max(20).optional(),
    rate: z.number("Enter a rate.").int().min(0, "0 or more.").max(MAX_AMOUNT),
    discount: z
      .number("Enter 0 or more.")
      .int()
      .min(0, "0 or more.")
      .max(10_000, "100 at most."),
    /** Used only without an item. An item has its own rate for each day. */
    gstRate: z.number().int().min(0).max(4000),
    ...batchFields,
  })
  .superRefine((line, context) => {
    if (line.itemId || line.description !== "") return
    context.addIssue({
      code: "custom",
      path: ["itemId"],
      message: "Choose an item, or describe it.",
    })
  })

const documentFields = {
  branchId: z.uuid("Choose a branch."),
  date: tradeDate,
  dueDate: day,
  placeOfSupply: z
    .string()
    .refine(
      (code) => PARTY_STATES.some((state) => state.code === code),
      "Choose a state."
    ),
  reference: z.string().trim().max(50, "Use 50 characters at most."),
  reverseCharge: z.boolean(),
  notes: z.string().trim().max(500, "Use 500 characters at most."),
  /** Only on orders: the unit where the goods go. Empty for the branch itself. */
  shipToId: z.uuid("Choose a unit.").nullish(),
  /** Only on bills: what is held back as tax. Left out, as usual for the vendor. Null for none. */
  tdsKind: z.enum(ALL_TDS_KINDS).nullish(),
}
const dueAfterDate = (document: { date: string; dueDate: string }) =>
  document.dueDate >= document.date
const dueTooEarly = {
  path: ["dueDate"],
  message: "This is before the document's own date.",
}

/** What the API takes: exact paise and thousandths. */
export const documentSchema = z
  .object({
    ...documentFields,
    contactId: z.uuid("Choose who it is for."),
    lines: z
      .array(lineSchema)
      .min(1, "Add at least one line.")
      .max(MAX_LINES, "100 lines at most."),
  })
  .refine(dueAfterDate, dueTooEarly)

export type DocumentValues = z.infer<typeof documentSchema>

const record = z.object({ id: z.string(), name: z.string() })
export type PickedRecord = z.infer<typeof record>
const picked = (message: string) =>
  record.nullable().transform((value, context) => {
    if (value) return value.id
    context.addIssue({ code: "custom", message })
    return z.NEVER
  })

const lineFormSchema = z
  .object({
    /** An item, or something described by hand, such as delivery or rent. */
    type: z.enum(["item", "other"]),
    item: record.nullable(),
    accountId: z.string(),
    description: z.string().trim().max(300, "Use 300 characters at most."),
    hsn: z.string().trim().max(8, "Use 8 digits at most."),
    quantity: quantityText.refine((quantity) => quantity > 0, "Must be above 0."),
    unit: z.string(),
    rate: amountText,
    discount: percentText,
    gstRate: z.string(),
    ...batchFormFields,
  })
  .superRefine((line, context) => {
    const refuse = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    if (line.type === "item" && !line.item) refuse("item", "Choose an item.")
    if (line.type === "other" && line.description === "")
      refuse("description", "Say what it is.")
  })
  .transform(({ type, item, accountId, gstRate, ...line }) => ({
    ...line,
    itemId: type === "item" ? item!.id : null,
    accountId: accountId || null,
    gstRate: Number(gstRate),
  }))

/** What the form holds: typed text and picked records. The result fits `documentSchema`. */
export const documentFormSchema = z
  .object({
    ...documentFields,
    contact: picked("Choose who it is for."),
    shipToId: z.string().transform((id) => id || null),
    tdsKind: z
      .enum(["", ...ALL_TDS_KINDS])
      .transform((kind) => (kind === "" ? null : kind)),
    lines: z.array(lineFormSchema).min(1, "Add at least one line.").max(MAX_LINES),
  })
  .refine(dueAfterDate, dueTooEarly)
  .transform(({ contact, ...document }): DocumentValues => ({
    ...document,
    contactId: contact,
  }))
export type DocumentFormInput = z.input<typeof documentFormSchema>

/** A credit or debit note takes back part of an invoice or bill, line by line. */
export const noteSchema = z.object({
  date: tradeDate,
  reason: z.string().trim().min(3, "Say why.").max(500, "Use 500 characters at most."),
  returnsStock: z.boolean(),
  lines: z
    .array(z.object({ lineId: z.uuid(), quantity: z.number().int().min(1) }))
    .min(1, "Enter a quantity for at least one line."),
})
export type NoteValues = z.infer<typeof noteSchema>

export const paymentSchema = z
  .object({
    branchId: z.uuid("Choose a branch."),
    contactId: z.uuid("Choose who it is."),
    date: tradeDate,
    amount: z.number("Enter an amount.").int().min(1, "Enter an amount.").max(MAX_AMOUNT),
    accountId: z.uuid("Choose an account."),
    reference: z.string().trim().max(50, "Use 50 characters at most."),
    settles: z
      .array(
        z
          .object({
            documentId: z.uuid(),
            amount: z.number().int().min(0),
            /** Held back by the customer and paid to the government in our name. */
            tds: z
              .number()
              .int()
              .min(0)
              .max(MAX_AMOUNT)
              .nullish()
              .transform((tds) => tds ?? 0),
          })
          .refine(({ amount, tds }) => amount + tds > 0, "Enter an amount.")
      )
      .max(200),
  })
  .superRefine((payment, context) => {
    const used = payment.settles.reduce((total, entry) => total + entry.amount, 0)
    if (used > payment.amount) {
      context.addIssue({
        code: "custom",
        path: ["amount"],
        message: "This is less than what it should cover.",
      })
    }
    if (
      new Set(payment.settles.map((entry) => entry.documentId)).size !==
      payment.settles.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["settles"],
        message: "A document is listed twice.",
      })
    }
  })
export type PaymentValues = z.infer<typeof paymentSchema>

export const paymentFormSchema = z
  .object({
    branchId: z.uuid("Choose a branch."),
    contact: picked("Choose who it is."),
    date: tradeDate,
    amount: amountText.refine((amount) => amount > 0, "Enter an amount."),
    accountId: z.uuid("Choose an account."),
    reference: z.string().trim().max(50, "Use 50 characters at most."),
    /** The amount typed for each open invoice or bill. */
    settles: z.array(
      z.object({ documentId: z.string(), amount: amountText, tds: amountText })
    ),
  })
  .transform(({ contact, settles, ...payment }): PaymentValues => ({
    ...payment,
    contactId: contact,
    settles: settles.filter((entry) => entry.amount + entry.tds > 0),
  }))
export type PaymentFormInput = z.input<typeof paymentFormSchema>

/** The same item may stand there once for each of its batches. */
const ofOneBatch = ({ itemId, batch = "" }: { itemId: string; batch?: string }) =>
  `${itemId} ${batch.toLowerCase()}`

export const adjustmentSchema = z.object({
  branchId: z.uuid("Choose a branch."),
  date: tradeDate,
  reason: z.string().trim().min(3, "Say why.").max(300, "Use 300 characters at most."),
  accountId: z.uuid("Choose an account."),
  lines: z
    .array(
      z.object({
        itemId: z.uuid("Choose an item."),
        quantity: z
          .number("Enter a quantity.")
          .int()
          .refine((quantity) => quantity !== 0, "Enter a quantity."),
        unitCost: z.number("Enter a cost.").int().min(0).max(MAX_AMOUNT),
        ...batchFields,
      })
    )
    .min(1, "Add at least one item.")
    .max(MAX_LINES)
    .refine(
      (lines) => new Set(lines.map(ofOneBatch)).size === lines.length,
      "An item is listed twice."
    ),
})
export type AdjustmentValues = z.infer<typeof adjustmentSchema>

export const adjustmentFormSchema = z
  .object({
    branchId: z.uuid("Choose a branch."),
    date: tradeDate,
    reason: z.string().trim().min(3, "Say why.").max(300, "Use 300 characters at most."),
    accountId: z.uuid("Choose an account."),
    lines: z
      .array(
        z
          .object({
            item: picked("Choose an item."),
            direction: z.enum(["add", "take"]),
            quantity: quantityText.refine((quantity) => quantity > 0, "Must be above 0."),
            unitCost: amountText,
            ...batchFormFields,
          })
          .transform(
            ({
              item,
              direction,
              quantity,
              unitCost,
              batch,
              expiresOn,
            }): AdjustmentValues["lines"][number] => ({
              batch,
              expiresOn: direction === "add" ? expiresOn : null,
              itemId: item,
              quantity: direction === "add" ? quantity : -quantity,
              unitCost: direction === "add" ? unitCost : 0,
            })
          )
      )
      .min(1, "Add at least one item."),
  })
  .pipe(adjustmentSchema)
export type AdjustmentFormInput = z.input<typeof adjustmentFormSchema>

export const transferSchema = z
  .object({
    fromBranchId: z.uuid("Choose a branch."),
    toBranchId: z.uuid("Choose a branch."),
    date: tradeDate,
    notes: z.string().trim().max(300, "Use 300 characters at most."),
    lines: z
      .array(
        z.object({
          itemId: z.uuid("Choose an item."),
          quantity: z.number("Enter a quantity.").int().min(1, "Must be above 0."),
          batch: batchNumber.optional(),
        })
      )
      .min(1, "Add at least one item.")
      .max(MAX_LINES)
      .refine(
        (lines) => new Set(lines.map(ofOneBatch)).size === lines.length,
        "An item is listed twice."
      ),
  })
  .refine((transfer) => transfer.fromBranchId !== transfer.toBranchId, {
    path: ["toBranchId"],
    message: "Choose a different branch.",
  })
export type TransferValues = z.infer<typeof transferSchema>

export const transferFormSchema = z
  .object({
    fromBranchId: z.string(),
    toBranchId: z.string(),
    date: z.string(),
    notes: z.string(),
    lines: z.array(
      z
        .object({
          item: picked("Choose an item."),
          quantity: quantityText,
          batch: batchNumber,
        })
        .transform(({ item, ...line }): TransferValues["lines"][number] => ({
          ...line,
          itemId: item,
        }))
    ),
  })
  .pipe(transferSchema)
export type TransferFormInput = z.input<typeof transferFormSchema>

export const noteFormSchema = z
  .object({
    date: z.string(),
    reason: z.string(),
    returnsStock: z.boolean(),
    lines: z.array(z.object({ lineId: z.string(), quantity: optionalQuantityText })),
  })
  .transform((note) => ({
    ...note,
    lines: note.lines.filter((line) => line.quantity > 0),
  }))
  .pipe(noteSchema)
export type NoteFormInput = z.input<typeof noteFormSchema>
