import "server-only"
import { and, eq, inArray, isNull } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import { addAmounts, gstRatesOn, lineAmounts, taxTreatment } from "@/shared/gst"
import { MAX_AMOUNT, type Thousandths } from "@/shared/money"
import { DOCUMENT_KINDS, type DocumentKind } from "@/shared/trade/document-kinds"
import type { DocumentValues } from "@/shared/trade/document.schema"
import { ONE } from "@/shared/trade/units"
import { accounts } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { listedIn } from "../access/branch-lists"
import type { Workspace } from "../access/workspace"
import { findOpenItems, gstRatesOnDay, type Item } from "../items/items.service"

type Business = { stateCode: string; gstin: string | null }

/** Everything the tax depends on. The browser's own totals are never used. */
export type PricingFacts = {
  kind: DocumentKind
  branch: Business & { id: string }
  contact: Business
  date: IsoDate
  placeOfSupply: string
  reverseCharge: boolean
  lines: PricingLine[]
}

/** `perUnit` comes only from a paper that is there already, and never from the browser. */
export type PricingLine = DocumentValues["lines"][number] & { perUnit?: Thousandths }

/** A line keeps the size that its paper had, also after the item comes in another one. */
function unitOf(item: Item | undefined, line: PricingLine, index: number) {
  const counted = { unit: item?.unit ?? "", perUnit: ONE, baseUnit: item?.unit ?? "" }
  if (!item || !line.unit || line.unit === item.unit || line.perUnit === ONE)
    return counted
  const size = line.perUnit ?? (line.unit === item.packUnit ? item.packSize : null)
  if (!size)
    throw new AppError(
      "INVALID",
      `${item.name} does not come in this unit.`,
      `lines.${index}.quantity`
    )
  return { unit: line.unit, perUnit: size, baseUnit: item.unit }
}

export async function priceDocument(workspace: Workspace, facts: PricingFacts) {
  const { lines, date } = facts
  const { side } = DOCUMENT_KINDS[facts.kind]
  const isSale = side === "sales"
  const { placeOfSupply, reverseCharge, interState, hasGst } = taxTreatment({
    ...facts,
    side,
  })
  if (reverseCharge && facts.branch.gstin === null) {
    throw new AppError(
      "INVALID",
      "Reverse charge needs a branch with a GSTIN.",
      "reverseCharge"
    )
  }

  const items = await findOpenItems(
    workspace,
    lines.flatMap((line) => line.itemId ?? []),
    facts.branch.id
  )
  const itemRates = await gstRatesOnDay(workspace, items, date)
  await checkCostAccounts(
    workspace,
    isSale,
    lines.map((line) => line.accountId),
    facts.branch.id
  )

  const priced = lines.map((line, index) => {
    const item = line.itemId ? items.get(line.itemId) : undefined
    if (!item && !gstRatesOn(date).includes(line.gstRate)) {
      throw new AppError(
        "INVALID",
        "This GST rate did not exist on that day.",
        `lines.${index}.gstRate`
      )
    }
    const gstRate = !hasGst ? 0 : item ? itemRates.get(item.id)! : line.gstRate
    const { itemId, quantity, rate, discount } = line
    return {
      itemId,
      quantity,
      rate,
      discount,
      lineNumber: index + 1,
      accountId: item?.tracksStock ? null : line.accountId,
      description: line.description || item!.name,
      hsn: item?.hsn ?? line.hsn,
      ...unitOf(item, line, index),
      batch: item?.tracksBatches ? (line.batch ?? "") : "",
      expiresOn: item?.tracksBatches ? (line.expiresOn ?? null) : null,
      gstRate,
      ...lineAmounts({ ...line, gstRate }, interState),
    }
  })
  const amounts = addAmounts(priced)
  const { taxable, cgst, sgst, igst, tax } = amounts
  const total = reverseCharge ? taxable : taxable + tax
  if (taxable + tax > MAX_AMOUNT)
    throw new AppError("INVALID", "This amount is too large.")
  return {
    lines: priced,
    header: { taxable, cgst, sgst, igst, total, placeOfSupply, reverseCharge },
  }
}

async function checkCostAccounts(
  { tx, access }: Workspace,
  isSale: boolean,
  chosen: (string | null)[],
  branchId: string
) {
  const ids = [...new Set(chosen.flatMap((id) => id ?? []))]
  if (ids.length === 0) return
  if (isSale) throw new AppError("INVALID", "A sale has no cost account.")
  const found = await tx
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.orgId, access.organisation.id),
        inArray(accounts.id, ids),
        isNull(accounts.closedAt),
        listedIn(accounts.branchIds, branchId)
      )
    )
  if (found.length !== ids.length) throw notFound("One of the accounts")
  // Accounts such as Receivables are only for the app itself.
  const wrong = found.find(
    (account) =>
      account.type !== "expense" && (account.type !== "asset" || account.systemKey)
  )
  if (wrong) throw new AppError("INVALID", `"${wrong.name}" is not an account for costs.`)
}
