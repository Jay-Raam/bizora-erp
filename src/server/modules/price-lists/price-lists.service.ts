import "server-only"
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm"
import { formatMoney, type Paise } from "@/shared/money"
import {
  describeChange,
  rateOnList,
  type PriceListValues,
} from "@/shared/trade/price-list.schema"
import { contacts, items, priceListRates, priceLists } from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"

/**
 * Rates for some customers, such as wholesale. They only suggest: whoever writes an invoice can
 * type another rate. All branches share them, so changing one takes the right for all branches.
 */

const mayChange = ({ access }: Workspace) => access.canEverywhere("item.edit")
const orgOf = ({ access }: Workspace) => access.organisation.id

export async function listPriceLists(workspace: Workspace, withClosed = false) {
  return workspace.tx
    .select({
      id: priceLists.id,
      name: priceLists.name,
      change: priceLists.change,
      closed: sql<boolean>`${priceLists.closedAt} is not null`,
      customers: workspace.tx.$count(contacts, eq(contacts.priceListId, priceLists.id)),
      ownRates: workspace.tx.$count(
        priceListRates,
        eq(priceListRates.priceListId, priceLists.id)
      ),
    })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.orgId, orgOf(workspace)),
        withClosed ? undefined : isNull(priceLists.closedAt)
      )
    )
    .orderBy(sql`${priceLists.closedAt} is not null`, asc(priceLists.name))
}

/** For showing. A closed one says so, because its rates no longer count. */
export async function priceListNames(workspace: Workspace): Promise<Map<string, string>> {
  const rows = await workspace.tx
    .select({ id: priceLists.id, name: priceLists.name, closedAt: priceLists.closedAt })
    .from(priceLists)
    .where(eq(priceLists.orgId, orgOf(workspace)))
  return new Map(
    rows.map(({ id, name, closedAt }) => [id, closedAt ? `${name} (closed)` : name])
  )
}

/** Before a customer gets it. */
export async function checkPriceList(workspace: Workspace, id: string) {
  const lists = await listPriceLists(workspace, true)
  if (!lists.some((list) => list.id === id))
    throw new AppError("INVALID", "Choose a price list.", "priceListId")
}

async function lockList(workspace: Workspace, id: string) {
  if (!mayChange(workspace)) throw notAllowed()
  const [list] = await workspace.tx
    .select()
    .from(priceLists)
    .where(and(eq(priceLists.orgId, orgOf(workspace)), eq(priceLists.id, id)))
    .for("update")
  if (!list) throw notFound("The price list")
  return list
}

/** One list with the items that have a rate of their own. */
export async function getPriceList(workspace: Workspace, id: string) {
  const list = (await listPriceLists(workspace, true)).find((entry) => entry.id === id)
  if (!list) throw notFound("The price list")
  const rates = await workspace.tx
    .select({
      itemId: items.id,
      code: items.code,
      name: items.name,
      unit: items.unit,
      normal: items.saleRate,
      rate: priceListRates.rate,
    })
    .from(priceListRates)
    .innerJoin(items, eq(items.id, priceListRates.itemId))
    .where(
      and(eq(priceListRates.orgId, orgOf(workspace)), eq(priceListRates.priceListId, id))
    )
    .orderBy(asc(items.name), asc(items.id))
    .limit(1_000)
  return { ...list, rates, mayChange: mayChange(workspace) }
}

/** Leave the id out for a new one. */
export async function savePriceList(
  workspace: Workspace,
  id: string | null,
  values: PriceListValues
): Promise<string> {
  const before = id ? await lockList(workspace, id) : null
  if (!mayChange(workspace)) throw notAllowed()
  const { tx } = workspace
  const [after] = await savingName(() =>
    id
      ? tx.update(priceLists).set(values).where(eq(priceLists.id, id)).returning()
      : tx
          .insert(priceLists)
          .values({ ...values, orgId: orgOf(workspace) })
          .returning()
  )
  const describe = ({ name, change }: PriceListValues) => ({
    name,
    change: describeChange(change),
  })
  const changes = findChanges(
    { name: "Name", change: "Rates" },
    before ? describe(before) : {},
    describe(after)
  )
  if (changes.length > 0)
    await record(workspace, after, before ? "changed" : "added", changes)
  return after.id
}

async function savingName<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "There is a price list with this name.", "name")
  }
}

/** Null takes the own rate away, and the share of the normal rate counts again. */
export async function setListRate(
  workspace: Workspace,
  id: string,
  itemId: string,
  rate: Paise | null
) {
  const list = await lockList(workspace, id)
  const { tx } = workspace
  const [item] = await tx
    .select({ name: items.name })
    .from(items)
    .where(and(eq(items.orgId, orgOf(workspace)), eq(items.id, itemId)))
  if (!item) throw notFound("The item")
  const own = and(eq(priceListRates.priceListId, id), eq(priceListRates.itemId, itemId))
  const [before] = await tx.select().from(priceListRates).where(own)
  if ((before?.rate ?? null) === rate) return
  if (rate === null) await tx.delete(priceListRates).where(own)
  else
    await tx
      .insert(priceListRates)
      .values({ orgId: orgOf(workspace), priceListId: id, itemId, rate })
      .onConflictDoUpdate({
        target: [priceListRates.priceListId, priceListRates.itemId],
        set: { rate },
      })
  await record(workspace, list, "rate", [
    {
      field: item.name,
      before: before ? formatMoney(before.rate) : null,
      after: rate === null ? null : formatMoney(rate),
    },
  ])
}

/** A closed one stays with its customers, whose invoices then start with the normal rates. */
export async function setPriceListClosed(
  workspace: Workspace,
  id: string,
  closed: boolean
) {
  const list = await lockList(workspace, id)
  if ((list.closedAt !== null) === closed) return
  await workspace.tx
    .update(priceLists)
    .set({ closedAt: closed ? new Date() : null })
    .where(eq(priceLists.id, id))
  await record(workspace, list, closed ? "closed" : "reopened")
}

const record = (
  workspace: Workspace,
  { id, name }: { id: string; name: string },
  action: string,
  changes: { field: string; before: string | null; after: string | null }[] = []
) =>
  recordHistory(workspace, {
    action: `priceList.${action}`,
    entityType: "priceList",
    entityId: id,
    label: name,
    changes,
  })

/** The list a customer buys by, unless it is closed. */
async function listOf(workspace: Workspace, contactId: string) {
  const [customer] = await workspace.tx
    .select({ list: { id: priceLists.id, change: priceLists.change } })
    .from(contacts)
    .leftJoin(
      priceLists,
      and(eq(priceLists.id, contacts.priceListId), isNull(priceLists.closedAt))
    )
    .where(and(eq(contacts.orgId, orgOf(workspace)), eq(contacts.id, contactId)))
  if (!customer) throw notFound("The customer")
  return customer.list
}

/** What these items cost one customer, to fill in an invoice. Without one, the normal rates. */
export async function ratesFor(
  workspace: Workspace,
  contactId: string | null,
  itemIds: string[]
): Promise<{ itemId: string; rate: Paise; packSize: number | null }[]> {
  const { tx } = workspace
  const list = contactId ? await listOf(workspace, contactId) : null
  const rows = await tx
    .select({
      itemId: items.id,
      normal: items.saleRate,
      own: priceListRates.rate,
      packSize: items.packSize,
    })
    .from(items)
    .leftJoin(
      priceListRates,
      list
        ? and(
            eq(priceListRates.itemId, items.id),
            eq(priceListRates.priceListId, list.id)
          )
        : sql`false`
    )
    .where(and(eq(items.orgId, orgOf(workspace)), inArray(items.id, itemIds)))
  return rows.map(({ itemId, normal, own, packSize }) => ({
    itemId,
    packSize,
    rate: rateOnList(normal, list?.change ?? 0, own),
  }))
}
