import "server-only"
import { randomUUID } from "node:crypto"
import { and, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import type { AssetValues, LeavingValues } from "@/shared/accounting/asset.schema"
import { METHOD_LABELS, writtenOffBy, yearsOf } from "@/shared/accounting/depreciation"
import {
  endOfMonth,
  formatDate,
  formatMonth,
  todayInIndia,
  type IsoDate,
} from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney, sum, type Paise } from "@/shared/money"
import { accounts, assetRunLines, assetRuns, assets, branches } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import {
  countRows,
  pageAfter,
  searchPattern,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { listedIn, takeTurnsFor } from "../access/branch-lists"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"
import {
  checkBooksOpen,
  postEntry,
  reverseEntry,
  systemAccounts,
} from "../ledger/ledger.service"
import type { BranchLine } from "../ledger/ledger.rules"
import { findBranch } from "../organisation/organisation.service"
import { checkMoneyAccount } from "../payments/payments.service"

/**
 * Machines, computers, vehicles and other things that are used for years. Buying one is a bill
 * and posts nothing here. Each run books what was written off since the last one, and an asset
 * that leaves gets a run of its own. A run is never changed, only undone as a whole.
 */

type Asset = typeof assets.$inferSelect

const orgOf = ({ access }: Workspace) => access.organisation.id

/**
 * Booked here so far, without what was written off before Bizora. The table is written out:
 * Drizzle leaves it away in a query without joins, and "id" would then be the id of the run.
 */
const booked = sql<number>`(select coalesce(sum(l.amount), 0) from asset_run_lines l
  join asset_runs r on r.id = l.run_id
  where l.asset_id = assets.id and r.cancelled_at is null)`.mapWith(Number)

// ---------- Reading ----------

export type AssetSort = "name" | "usedFrom" | "cost"
const SORT: Record<AssetSort, SortColumn> = {
  name: { column: assets.name, type: "text" },
  usedFrom: { column: assets.usedFrom, type: "date" },
  cost: { column: assets.cost, type: "bigint" },
}

export async function listAssets(
  workspace: Workspace,
  request: PageRequest<AssetSort> & { gone?: boolean | null }
) {
  const { tx } = workspace
  const page = pageAfter(request, SORT, assets.id, { field: "name", descending: false })
  const search = request.search?.trim()
  const matches = and(
    eq(assets.orgId, orgOf(workspace)),
    request.gone ? isNotNull(assets.goneOn) : isNull(assets.goneOn),
    search
      ? or(
          ilike(assets.name, searchPattern(search)),
          ilike(assets.number, searchPattern(search))
        )
      : undefined
  )
  const total = await countRows(tx, assets, matches)
  const rows = await tx
    .select({
      id: assets.id,
      name: assets.name,
      number: assets.number,
      branch: branches.name,
      account: accounts.name,
      usedFrom: assets.usedFrom,
      goneOn: assets.goneOn,
      cost: assets.cost,
      writtenOff: sql<number>`${assets.opening} + ${booked}`.mapWith(Number),
      sortValue: page.sortValue,
    })
    .from(assets)
    .innerJoin(branches, eq(branches.id, assets.branchId))
    .innerJoin(accounts, eq(accounts.id, assets.accountId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

/** All that are in use together, and the last runs. */
export async function assetsOverview(workspace: Workspace) {
  const { tx } = workspace
  const [totals] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      cost: sql<number>`coalesce(sum(${assets.cost}), 0)`.mapWith(Number),
      writtenOff: sql<number>`coalesce(sum(${assets.opening} + ${booked}), 0)`.mapWith(
        Number
      ),
    })
    .from(assets)
    .where(and(eq(assets.orgId, orgOf(workspace)), isNull(assets.goneOn)))
  const runs = await tx
    .select({
      id: assetRuns.id,
      branchId: assetRuns.branchId,
      branch: branches.name,
      through: assetRuns.through,
      amount: assetRuns.amount,
      undone: sql<boolean>`${assetRuns.cancelledAt} is not null`,
      assets: tx.$count(assetRunLines, eq(assetRunLines.runId, assetRuns.id)),
    })
    .from(assetRuns)
    .innerJoin(branches, eq(branches.id, assetRuns.branchId))
    .where(and(eq(assetRuns.orgId, orgOf(workspace)), eq(assetRuns.leaving, false)))
    .orderBy(desc(assetRuns.through), desc(assetRuns.createdAt), desc(assetRuns.id))
    .limit(24)
  return { ...totals, runs }
}

export async function getAsset(workspace: Workspace, id: string) {
  const { tx } = workspace
  const [found] = await tx
    .select({ asset: assets, branch: branches.name, account: accounts.name, booked })
    .from(assets)
    .innerJoin(branches, eq(branches.id, assets.branchId))
    .innerJoin(accounts, eq(accounts.id, assets.accountId))
    .where(and(eq(assets.orgId, orgOf(workspace)), eq(assets.id, id)))
  if (!found) throw notFound("The asset")
  const { asset, branch, account } = found
  const bookings = await tx
    .select({
      runId: assetRuns.id,
      through: assetRuns.through,
      amount: assetRunLines.amount,
      leaving: assetRuns.leaving,
      undone: sql<boolean>`${assetRuns.cancelledAt} is not null`,
    })
    .from(assetRunLines)
    .innerJoin(assetRuns, eq(assetRuns.id, assetRunLines.runId))
    .where(eq(assetRunLines.assetId, id))
    .orderBy(desc(assetRuns.through), desc(assetRuns.createdAt))
    .limit(120)
  return {
    ...asset,
    branch,
    account,
    writtenOff: asset.opening + found.booked,
    bookings,
    years: asset.goneOn ? [] : yearsOf(asset),
  }
}

// ---------- Writing ----------

const describe = (asset: Asset | AssetValues) => ({
  name: asset.name,
  number: asset.number,
  note: asset.note,
  usedFrom: formatDate(asset.usedFrom),
  cost: formatMoney(asset.cost),
  residual: asset.residual ? formatMoney(asset.residual) : null,
  method: METHOD_LABELS[asset.method],
  life: asset.lifeMonths ? `${asset.lifeMonths / 12} years` : null,
  rate: asset.rate ? formatRate(asset.rate) : null,
  opening: asset.opening ? formatMoney(asset.opening) : null,
  openingOn: asset.openingOn ? formatDate(asset.openingOn) : null,
})
const LABELS = {
  name: "Name",
  number: "Number",
  note: "Note",
  usedFrom: "In use since",
  cost: "Cost",
  residual: "Worth at the end",
  method: "Loses value",
  life: "Life",
  rate: "Per year",
  opening: "Written off before",
  openingOn: "Until",
}

const record = (
  workspace: Workspace,
  { id, name, branchId }: { id: string; name: string; branchId: string },
  action: string,
  changes: { field: string; before: string | null; after: string | null }[] = []
) =>
  recordHistory(workspace, {
    action: `asset.${action}`,
    entityType: "asset",
    entityId: id,
    label: name,
    branchId,
    changes,
  })

/** One at a time in a branch, so that nothing is booked twice and no change slips between. */
const takeTurns = (workspace: Workspace, branchId: string) =>
  takeTurnsFor(workspace, `assets ${branchId}`)

async function findAsset(workspace: Workspace, id: string) {
  const find = () =>
    workspace.tx
      .select({ asset: assets, booked })
      .from(assets)
      .where(and(eq(assets.orgId, orgOf(workspace)), eq(assets.id, id)))
  const [found] = await find()
  if (!found) throw notFound("The asset")
  await takeTurns(workspace, found.asset.branchId)
  const [now] = await find()
  return now
}

/** Leave the id out for a new one. */
export async function saveAsset(
  workspace: Workspace,
  id: string | null,
  values: AssetValues
): Promise<string> {
  const { tx, access } = workspace
  if (!access.can(id ? "asset.edit" : "asset.add", values.branchId)) throw notAllowed()
  if (!id) {
    await findBranch(workspace, values.branchId, true)
    await checkAssetAccount(workspace, values)
    const [asset] = await tx
      .insert(assets)
      .values({ ...values, orgId: orgOf(workspace), createdBy: access.user.id })
      .returning()
    await record(workspace, asset, "added", findChanges(LABELS, {}, describe(asset)))
    return asset.id
  }
  const { asset: before, booked: done } = await findAsset(workspace, id)
  const { branchId, ...changed } = values
  if (branchId !== before.branchId)
    throw new AppError("INVALID", "An asset stays in its branch.", "branchId")
  if (before.goneOn)
    throw new AppError("CONFLICT", "This asset is no longer in use. Take it back first.")
  const figures = (asset: Asset | AssetValues) =>
    JSON.stringify([
      asset.cost,
      asset.residual,
      asset.usedFrom,
      asset.method,
      asset.lifeMonths,
      asset.rate,
      asset.opening,
      asset.openingOn,
      asset.accountId,
    ])
  if (done > 0 && figures(before) !== figures(values))
    throw new AppError(
      "CONFLICT",
      "Depreciation is booked with these figures. Undo it first, then change them."
    )
  if (values.accountId !== before.accountId) await checkAssetAccount(workspace, values)
  const [after] = await tx
    .update(assets)
    .set(changed)
    .where(eq(assets.id, id))
    .returning()
  const changes = findChanges(LABELS, describe(before), describe(after))
  if (changes.length > 0) await record(workspace, after, "changed", changes)
  return id
}

/** One of the organisation's own asset accounts, such as Furniture and equipment. */
async function checkAssetAccount(
  workspace: Workspace,
  { accountId, branchId }: { accountId: string; branchId: string }
) {
  const [account] = await workspace.tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.orgId, orgOf(workspace)),
        eq(accounts.id, accountId),
        eq(accounts.type, "asset"),
        eq(accounts.holdsMoney, false),
        isNull(accounts.systemKey),
        isNull(accounts.closedAt),
        listedIn(accounts.branchIds, branchId)
      )
    )
  if (!account) throw new AppError("INVALID", "Choose an asset account.", "accountId")
}

// ---------- Depreciation ----------

/** What is still to book for one branch until the end of a month. */
export async function previewDepreciation(
  workspace: Workspace,
  branchId: string,
  month: string
) {
  if (!workspace.access.can("asset.view", branchId)) throw notAllowed()
  const through = endOfMonth(`${month}-01`)
  const rows = await workspace.tx
    .select({ asset: assets, booked })
    .from(assets)
    .where(
      and(
        eq(assets.orgId, orgOf(workspace)),
        eq(assets.branchId, branchId),
        isNull(assets.goneOn)
      )
    )
    .orderBy(assets.name, assets.id)
  const lines = rows.flatMap(({ asset, booked: done }) => {
    const amount = writtenOffBy(asset, through) - asset.opening - done
    return amount > 0 ? [{ assetId: asset.id, name: asset.name, amount }] : []
  })
  return { through, lines, total: sum(lines.map((line) => line.amount)) }
}

/** Books it as one entry on the last day of the month. */
export async function bookDepreciation(
  workspace: Workspace,
  branchId: string,
  month: string
): Promise<string> {
  const { tx, access } = workspace
  if (!access.can("asset.edit", branchId)) throw notAllowed()
  const branch = await findBranch(workspace, branchId, true)
  await takeTurns(workspace, branchId)
  const { through, lines, total } = await previewDepreciation(workspace, branchId, month)
  if (through > todayInIndia())
    throw new AppError("INVALID", "This month is not over yet.", "month")
  if (total === 0)
    throw new AppError(
      "CONFLICT",
      `There is nothing to book until the end of ${formatMonth(month)}.`
    )
  checkBooksOpen(workspace, through)
  const id = randomUUID()
  const keys = await systemAccounts(workspace)
  const entry = await postEntry(workspace, {
    branchId,
    date: through,
    memo: `Depreciation until ${formatDate(through)}`,
    series: "DP",
    source: { type: "depreciation", id },
    lines: [
      line(need(keys, "depreciation"), total),
      line(need(keys, "accumulated_depreciation"), -total),
    ],
  })
  await tx.insert(assetRuns).values({
    id,
    orgId: orgOf(workspace),
    branchId,
    through,
    leaving: false,
    amount: total,
    entryId: entry.id,
    createdBy: access.user.id,
  })
  await tx.insert(assetRunLines).values(
    lines.map(({ assetId, amount }) => ({
      orgId: orgOf(workspace),
      runId: id,
      assetId,
      amount,
    }))
  )
  await record(
    workspace,
    { id, name: `${branch.name}, until ${formatDate(through)}`, branchId },
    "depreciated",
    [{ field: "Amount", before: null, after: formatMoney(total) }]
  )
  return id
}

function need(keys: Map<string, string>, key: string): string {
  const id = keys.get(key)
  if (!id) throw new Error(`The account "${key}" is missing`)
  return id
}

/** Above zero is a debit, and below zero a credit. */
const line = (accountId: string, amount: Paise): BranchLine => ({
  accountId,
  debit: Math.max(amount, 0),
  credit: Math.max(-amount, 0),
  note: "",
})

// ---------- Leaving ----------

/** Writes it off until this day, then takes it out of the books with its profit or loss. */
export async function takeOut(
  workspace: Workspace,
  id: string,
  { date, how, price, accountId }: LeavingValues
) {
  const { tx, access } = workspace
  const { asset, booked: done } = await findAsset(workspace, id)
  const { branchId } = asset
  if (!access.can("asset.edit", branchId)) throw notAllowed()
  if (asset.goneOn) throw new AppError("CONFLICT", "This asset is no longer in use.")
  if (date > todayInIndia())
    throw new AppError("INVALID", "This day has not come yet.", "date")
  const since = await bookedUntil(workspace, asset)
  if (date < since)
    throw new AppError(
      "INVALID",
      `Its figures go until ${formatDate(since)}. Use that day or a later one.`,
      "date"
    )
  checkBooksOpen(workspace, date)
  if (how === "money") await checkMoneyAccount(workspace, accountId!, branchId)

  const last = writtenOffBy(asset, date) - asset.opening - done
  const before = asset.opening + done
  const result = price - (asset.cost - before - last)
  const keys = await systemAccounts(workspace)
  const runId = randomUUID()
  const entry = await postEntry(workspace, {
    branchId,
    date,
    memo: `${how === "scrapped" ? "Thrown away" : "Sold"}: ${asset.name}`,
    series: "DP",
    source: { type: "assetGone", id: runId },
    lines: [
      line(need(keys, "depreciation"), last),
      line(need(keys, "accumulated_depreciation"), before),
      // Its invoice counted the price as sales. An old machine is not what the shop sells.
      ...(price > 0
        ? [line(how === "money" ? accountId! : need(keys, "sales"), price)]
        : []),
      line(need(keys, "asset_result"), -result),
      line(asset.accountId, -asset.cost),
    ].filter(({ debit, credit }) => debit + credit > 0),
  })
  await tx.insert(assetRuns).values({
    id: runId,
    orgId: orgOf(workspace),
    branchId,
    through: date,
    leaving: true,
    amount: last,
    entryId: entry.id,
    createdBy: access.user.id,
  })
  await tx
    .insert(assetRunLines)
    .values({ orgId: orgOf(workspace), runId, assetId: id, amount: last })
  await tx
    .update(assets)
    .set({ goneOn: date, gonePrice: price, goneHow: how })
    .where(eq(assets.id, id))
  await record(workspace, asset, "gone", [
    { field: "Date", before: null, after: formatDate(date) },
    { field: "Price", before: null, after: price ? formatMoney(price) : "None" },
    {
      field: result < 0 ? "Loss" : "Profit",
      before: null,
      after: formatMoney(Math.abs(result)),
    },
  ])
}

/** The last day that its figures cover already. */
async function bookedUntil({ tx }: Workspace, asset: Asset): Promise<IsoDate> {
  const [{ last }] = await tx
    .select({ last: sql<string | null>`max(${assetRuns.through})::text` })
    .from(assetRuns)
    .innerJoin(assetRunLines, eq(assetRunLines.runId, assetRuns.id))
    .where(and(eq(assetRunLines.assetId, asset.id), isNull(assetRuns.cancelledAt)))
  return [asset.usedFrom, asset.openingOn ?? "", last ?? ""].toSorted().at(-1)!
}

/** Takes one run back. The next one then books the same again, so nothing is lost. */
export async function undoRun(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const find = () =>
    tx
      .select()
      .from(assetRuns)
      .where(and(eq(assetRuns.orgId, orgOf(workspace)), eq(assetRuns.id, id)))
  const [seen] = await find()
  if (!seen) throw notFound("This booking")
  if (!access.can("asset.delete", seen.branchId)) throw notAllowed()
  await takeTurns(workspace, seen.branchId)
  const [run] = await find()
  if (run.cancelledAt) throw new AppError("CONFLICT", "This is undone already.")
  const touched = await tx
    .select({ id: assets.id, name: assets.name, goneOn: assets.goneOn })
    .from(assets)
    .innerJoin(assetRunLines, eq(assetRunLines.assetId, assets.id))
    .where(eq(assetRunLines.runId, id))
  const gone = touched.find((asset) => asset.goneOn)
  if (!run.leaving && gone)
    throw new AppError(
      "CONFLICT",
      `${gone.name} left after this. Take it back first, then undo this.`
    )
  // On its own day, so that the year stays right. In closed books only today is left.
  const { closedThrough } = access.organisation
  const date =
    closedThrough && run.through <= closedThrough ? todayInIndia() : run.through
  checkBooksOpen(workspace, date)
  const label = run.leaving ? touched[0].name : `until ${formatDate(run.through)}`
  await reverseEntry(workspace, run.entryId, {
    date,
    memo: run.leaving ? `Taken back: ${label}` : `Undone: depreciation ${label}`,
    source: { type: run.leaving ? "assetGone" : "depreciation", id },
  })
  await tx.update(assetRuns).set({ cancelledAt: new Date() }).where(eq(assetRuns.id, id))
  if (run.leaving)
    await tx
      .update(assets)
      .set({ goneOn: null, gonePrice: null, goneHow: null })
      .where(
        inArray(
          assets.id,
          touched.map((asset) => asset.id)
        )
      )
  const { branchId } = run
  if (run.leaving) await record(workspace, { ...touched[0], branchId }, "returned")
  else
    await record(workspace, { id, name: `Depreciation ${label}`, branchId }, "undone", [
      { field: "Amount", before: formatMoney(run.amount), after: null },
    ])
}
