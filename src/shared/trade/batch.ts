import { z } from "zod"
import { formatDate, type IsoDate } from "../dates"
import type { Thousandths } from "../money"

/** Goods of one item that were made or dyed together, and often go bad on the same day. */
export type Batch = { id: string; number: string; expiresOn: IsoDate | null }
/** How much of a batch moved, or is on the shelf. */
export type BatchPart = Batch & { quantity: Thousandths }

export const batchNumber = z.string().trim().max(40, "Use 40 characters at most.")
export const expiryDay = z.iso
  .date("Enter a date.")
  .refine((date) => date >= "2000-01-01" && date < "2100-01-01", "Enter a date.")

/** On a line of a paper. An empty number means: take what expires first. */
export const batchFields = {
  batch: batchNumber.optional(),
  expiresOn: expiryDay.nullish(),
}
/** The same in a form, where nothing is an empty text. */
export const batchFormFields = {
  batch: batchNumber,
  expiresOn: z
    .union([z.literal(""), expiryDay], "Enter a date.")
    .transform((date) => date || null),
}

export const batchSchema = z.object({
  number: batchNumber.min(1, "Enter the batch number."),
  expiresOn: expiryDay.nullable(),
})
export type BatchValues = z.infer<typeof batchSchema>

export const isExpired = (expiresOn: IsoDate | null, on: IsoDate) =>
  expiresOn !== null && expiresOn < on

/** "B12, expires 31 Mar 2027", for papers and lists. */
export const describeBatch = ({ number, expiresOn }: Omit<Batch, "id">) =>
  expiresOn ? `${number}, expires ${formatDate(expiresOn)}` : number

/** What expires first comes first, and what never expires comes last. */
const byExpiry = (a: Batch, b: Batch) =>
  (a.expiresOn ?? "9999").localeCompare(b.expiresOn ?? "9999") ||
  a.number.localeCompare(b.number)

/**
 * Chooses the batches for goods that leave. What is there without a batch is older than the
 * batches, so it goes first. `short` is what could not be found.
 */
export function chooseBatches(
  shelf: BatchPart[],
  loose: Thousandths,
  quantity: Thousandths,
  /** Batches that had expired by this day are left alone. */
  freshOn: IsoDate | null
): { parts: BatchPart[]; short: Thousandths } {
  let rest = Math.max(quantity - Math.max(loose, 0), 0)
  const parts: BatchPart[] = []
  for (const batch of shelf.toSorted(byExpiry)) {
    if (rest === 0) break
    if (batch.quantity <= 0 || (freshOn && isExpired(batch.expiresOn, freshOn))) continue
    const taken = Math.min(batch.quantity, rest)
    parts.push({ ...batch, quantity: taken })
    rest -= taken
  }
  return { parts, short: rest }
}

/** The next part of what moved before, after `gone` of it has come back already. */
export function nextParts(
  moved: BatchPart[],
  gone: BatchPart[],
  quantity: Thousandths
): BatchPart[] {
  const back = new Map<string, Thousandths>()
  for (const { id, quantity: part } of gone) back.set(id, (back.get(id) ?? 0) + part)
  const parts: BatchPart[] = []
  let rest = quantity
  for (const batch of moved) {
    const used = Math.min(back.get(batch.id) ?? 0, batch.quantity)
    back.set(batch.id, (back.get(batch.id) ?? 0) - used)
    const taken = Math.min(batch.quantity - used, rest)
    if (taken > 0) parts.push({ ...batch, quantity: taken })
    rest -= Math.max(taken, 0)
  }
  return parts
}

export const batchesText = (parts: Omit<Batch, "id">[]) =>
  parts.map(describeBatch).join("; ")
