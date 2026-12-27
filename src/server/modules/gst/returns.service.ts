import "server-only"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import {
  addMonths,
  endOfMonth,
  formatDate,
  formatMonth,
  startOfFinancialYear,
  todayInIndia,
  type IsoDate,
} from "@/shared/dates"
import {
  dueDate,
  isTaxMonth,
  lastMonthToClaim,
  monthOf,
  nextMonth,
  periodLabel,
  quarterDueDate,
  quarterOf,
  type FormName,
  type TaxMonth,
} from "@/shared/gst-returns/periods"
import { NO_TAX, type TaxAmounts } from "@/shared/gst-returns/set-off"
import type { ReportTable } from "@/shared/reports/report"
import { gstQuarterly, gstReturns, users } from "../../db/schema"
import { AppError, isUniqueViolation, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { recordExport } from "../reports/reports.service"
import { select, shorten } from "../reports/figures"
import { gstr1File } from "./gstr1.file"
import { buildGstr1, totalsOf, type Gstr1 } from "./gstr1.rules"
import { buildGstr3b, type Gstr3b } from "./gstr3b.rules"
import { loadBookTax, loadInward, loadOutward, type InwardDocument } from "./return-data"
import { creditTable, gstr1Tables, gstr3bTables } from "./return-tables"

/** Something to look at before filing. An error has to be put right first. */
export type ReturnCheck = {
  level: "error" | "warning"
  text: string
  link: string | null
}

const orgOf = (workspace: Workspace) => workspace.access.organisation.id

function checkPlace(workspace: Workspace, gstin: string, month: TaxMonth) {
  if (!workspace.access.branches.some((branch) => branch.gstin === gstin))
    throw notFound("The GSTIN")
  if (!isTaxMonth(month)) throw new AppError("INVALID", "Choose a month.", "month")
}

// ---------- The calendar ----------

export type CalendarEntry = {
  gstin: string
  branches: string
  form: FormName
  /** The month, or the last month of the quarter. */
  month: TaxMonth
  label: string
  quarterly: boolean
  dueOn: IsoDate
  filed: { id: string; on: IsoDate; reference: string; by: string } | null
}

const MONTHS_SHOWN = 12

async function quarterlyOnes({ tx, access }: Workspace): Promise<Set<string>> {
  const rows = await tx
    .select({ gstin: gstQuarterly.gstin })
    .from(gstQuarterly)
    .where(eq(gstQuarterly.orgId, access.organisation.id))
  return new Set(rows.map((row) => row.gstin))
}

/** The months one return covers. */
const monthsOfReturn = async (workspace: Workspace, gstin: string, month: TaxMonth) =>
  (await quarterlyOnes(workspace)).has(gstin) ? quarterOf(month) : [month]

const dueOnFor = (form: FormName, gstin: string, month: TaxMonth, quarterly: boolean) =>
  quarterly ? quarterDueDate(form, month, gstin.slice(0, 2)) : dueDate(form, month)

/** Whether a GSTIN files each quarter. Returns already marked as filed stay as they are. */
export async function setQuarterly(
  workspace: Workspace,
  gstin: string,
  quarterly: boolean
) {
  const { tx, access } = workspace
  if (!access.branches.some((branch) => branch.gstin === gstin))
    throw notFound("The GSTIN")
  const orgId = access.organisation.id
  if (quarterly)
    await tx.insert(gstQuarterly).values({ orgId, gstin }).onConflictDoNothing()
  else
    await tx
      .delete(gstQuarterly)
      .where(and(eq(gstQuarterly.orgId, orgId), eq(gstQuarterly.gstin, gstin)))
  await recordHistory(workspace, {
    action: "gst.period",
    entityType: "gstReturn",
    entityId: orgId,
    label: gstin,
    changes: [
      { field: "Files", before: null, after: quarterly ? "Each quarter" : "Each month" },
    ],
  })
}

/** Every return of the last months for each GSTIN, the newest first. */
export async function listReturns(workspace: Workspace): Promise<CalendarEntry[]> {
  const { tx, access } = workspace
  const thisMonth = monthOf(todayInIndia())
  const starts = await select<{ gstin: string; first: TaxMonth }>(
    workspace,
    sql`select gstin, min(period) as first from (
          select case when kind in ('invoice', 'creditNote') then seller ->> 'gstin' else buyer ->> 'gstin' end as gstin,
                 tax_period as period
          from documents where org_id = ${orgOf(workspace)} and tax_period is not null
        ) d where gstin is not null group by 1`,
    []
  )
  const filed = await tx
    .select({
      id: gstReturns.id,
      gstin: gstReturns.gstin,
      form: gstReturns.form,
      month: gstReturns.period,
      on: gstReturns.filedOn,
      reference: gstReturns.reference,
      by: users.name,
    })
    .from(gstReturns)
    .leftJoin(users, eq(users.id, gstReturns.filedBy))
    .where(and(eq(gstReturns.orgId, orgOf(workspace)), isNull(gstReturns.undoneAt)))

  const gstins = [...new Set(access.branches.flatMap((branch) => branch.gstin ?? []))]
  const quarterlies = await quarterlyOnes(workspace)
  const oldest = addMonths(`${thisMonth}-01`, 1 - MONTHS_SHOWN).slice(0, 7)
  return gstins.sort().flatMap((gstin) => {
    const first = starts.find((entry) => entry.gstin === gstin)?.first ?? thisMonth
    const months: TaxMonth[] = []
    for (
      let month = first > oldest ? first : oldest;
      month <= thisMonth;
      month = nextMonth(month)
    )
      months.unshift(month)
    const quarterly = quarterlies.has(gstin)
    const periods = quarterly
      ? [...new Set(months.map((month) => quarterOf(month)[2]))]
      : months
    return periods.flatMap((month) =>
      (["GSTR-1", "GSTR-3B"] as const).map((form) => {
        const done = filed.find(
          (entry) => entry.gstin === gstin && entry.form === form && entry.month === month
        )
        return {
          gstin,
          branches: access.branches
            .filter((branch) => branch.gstin === gstin)
            .map((branch) => branch.name)
            .join(", "),
          form,
          month,
          label: periodLabel(month, quarterly),
          quarterly,
          dueOn: dueOnFor(form, gstin, month, quarterly),
          filed: done
            ? {
                id: done.id,
                on: done.on,
                reference: done.reference,
                by: done.by ?? "Someone who left",
              }
            : null,
        }
      })
    )
  })
}

// ---------- One return ----------

type Prepared = {
  gstr1: Gstr1
  gstr3b: Gstr3b
  inward: InwardDocument[]
  /** False when no earlier return says how much credit is left, so a person has to. */
  openingKnown: boolean
}

/** One month after another, because they share one connection to the database. */
async function gather<Row>(
  months: TaxMonth[],
  load: (month: TaxMonth) => Promise<Row[]>
): Promise<Row[]> {
  const all: Row[] = []
  for (const month of months) all.push(...(await load(month)))
  return all
}

const outwardOf = (workspace: Workspace, gstin: string, months: TaxMonth[]) =>
  gather(months, (month) => loadOutward(workspace, gstin, month))

async function prepare(
  workspace: Workspace,
  gstin: string,
  months: TaxMonth[],
  typedOpening: TaxAmounts | null
): Promise<Prepared> {
  const gstr1 = buildGstr1(await outwardOf(workspace, gstin, months))
  const inward = await gather(months, (month) => loadInward(workspace, gstin, month))
  const before = await openingFrom(workspace, gstin, months[0])
  return {
    gstr1,
    inward,
    gstr3b: buildGstr3b(gstr1, inward, before ?? typedOpening ?? NO_TAX),
    openingKnown: before !== null,
  }
}

/** The credit left in the return of the month before. */
async function openingFrom(
  { tx, access }: Workspace,
  gstin: string,
  month: TaxMonth
): Promise<TaxAmounts | null> {
  const [last] = await tx
    .select({ figures: gstReturns.figures })
    .from(gstReturns)
    .where(
      and(
        eq(gstReturns.orgId, access.organisation.id),
        eq(gstReturns.gstin, gstin),
        eq(gstReturns.form, "GSTR-3B"),
        eq(gstReturns.period, addMonths(`${month}-01`, -1).slice(0, 7)),
        isNull(gstReturns.undoneAt)
      )
    )
  if (!last) return null
  const { leftIgst, leftCgst, leftSgst } = last.figures
  return { igst: leftIgst, cgst: leftCgst, sgst: leftSgst }
}

export type GstReturnView = {
  form: FormName
  gstin: string
  month: TaxMonth
  label: string
  dueOn: IsoDate
  tables: ReportTable[]
  notes: string[]
  shortened: boolean
  checks: ReturnCheck[]
  filed: { id: string; on: IsoDate; reference: string; canUndo: boolean } | null
  openingKnown: boolean
  opening: TaxAmounts
}

export type ReturnRequest = {
  gstin: string
  form: FormName
  month: TaxMonth
  opening: TaxAmounts | null
}

export async function getReturn(
  workspace: Workspace,
  { gstin, form, month: asked, opening }: ReturnRequest
): Promise<GstReturnView> {
  checkPlace(workspace, gstin, asked)
  const months = await monthsOfReturn(workspace, gstin, asked)
  const quarterly = months.length > 1
  const month = months[months.length - 1]
  const prepared = await prepare(workspace, gstin, months, opening)
  const { gstr1, gstr3b, inward, openingKnown } = prepared
  const filed = await findFiled(workspace, gstin, form, month)
  const report =
    form === "GSTR-1"
      ? { tables: gstr1Tables(gstr1), notes: [] }
      : {
          tables: [
            ...gstr3bTables(gstr3b, await bookTax(workspace, gstin, months)),
            ...(inward.length > 0 ? [creditTable(inward)] : []),
          ],
          notes: [
            "The books can differ when a bill came after its own month was filed, when something was cancelled in a later month, or when a journal touched a tax account.",
          ],
        }
  return {
    form,
    gstin,
    month,
    label: periodLabel(month, quarterly),
    dueOn: dueOnFor(form, gstin, month, quarterly),
    ...shorten(report),
    checks: filed ? [] : await checkReturn(workspace, gstin, form, months, prepared),
    filed: filed && {
      id: filed.id,
      on: filed.filedOn,
      reference: filed.reference,
      canUndo: await isLast(workspace, gstin, form, month),
    },
    openingKnown,
    opening: gstr3b.opening,
  }
}

/** Tax in the books over all the months of one return. */
async function bookTax(workspace: Workspace, gstin: string, months: TaxMonth[]) {
  const total = { output: { ...NO_TAX }, input: { ...NO_TAX } }
  for (const month of months) {
    const one = await loadBookTax(workspace, gstin, month)
    for (const side of ["output", "input"] as const)
      for (const tax of ["igst", "cgst", "sgst"] as const)
        total[side][tax] += one[side][tax]
  }
  return total
}

async function findFiled(
  { tx, access }: Workspace,
  gstin: string,
  form: FormName,
  month: TaxMonth
) {
  const [filed] = await tx
    .select()
    .from(gstReturns)
    .where(
      and(
        eq(gstReturns.orgId, access.organisation.id),
        eq(gstReturns.gstin, gstin),
        eq(gstReturns.form, form),
        eq(gstReturns.period, month),
        isNull(gstReturns.undoneAt)
      )
    )
  return filed ?? null
}

/** E-invoices and longer HSN codes are reported to start above this yearly turnover. */
const LARGE_TURNOVER = 5_00_00_000_00

async function checkReturn(
  workspace: Workspace,
  gstin: string,
  form: FormName,
  months: TaxMonth[],
  { gstr1, inward }: Prepared
): Promise<ReturnCheck[]> {
  const month = months[months.length - 1]
  const label = periodLabel(month, months.length > 1)
  const checks: ReturnCheck[] = []
  const say = (level: ReturnCheck["level"], text: string, link: string | null = null) =>
    checks.push({ level, text, link })
  const today = todayInIndia()
  const lastDay = endOfMonth(`${month}-01`)
  if (today <= lastDay)
    say("error", `${label} is not over yet. The figures can still change.`)

  const isSales = form === "GSTR-1"
  const waiting = await select<{ kind: string; count: number }>(
    workspace,
    sql`select d.kind, count(*)::int as count
        from documents d join branches b on b.id = d.branch_id
        where d.org_id = ${orgOf(workspace)} and b.gstin = ${gstin} and d.status in ('draft', 'approval')
          and d.date between ${`${months[0]}-01`} and ${lastDay}
          and d.kind in ${isSales ? sql`('invoice', 'creditNote')` : sql`('bill', 'debitNote')`}
        group by 1`,
    []
  )
  const paths: Record<string, [one: string, many: string, link: string]> = {
    invoice: ["invoice", "invoices", "/sales/invoices?view=draft"],
    creditNote: ["credit note", "credit notes", "/sales/credit-notes?view=draft"],
    bill: ["bill", "bills", "/purchases/bills?view=draft"],
    debitNote: ["debit note", "debit notes", "/purchases/debit-notes?view=draft"],
  }
  for (const { kind, count } of waiting) {
    const [one, many, link] = paths[kind]
    say(
      "warning",
      `${count} ${count === 1 ? one : many} of this time ${count === 1 ? "is" : "are"} still a draft or in approval, so not in this return.`,
      link
    )
  }

  if (isSales) await checkSales(workspace, gstr1, lastDay, say)
  else {
    if (!(await findFiled(workspace, gstin, "GSTR-1", month)))
      say("error", `File the GSTR-1 of ${label} first.`, "/gst")
    for (const document of inward) {
      if (month > lastMonthToClaim(document.date))
        say(
          "error",
          `The tax of ${document.number} from ${document.party} could be claimed only until ${formatMonth(lastMonthToClaim(document.date))}.`,
          document.link
        )
    }
  }
  return checks
}

async function checkSales(
  workspace: Workspace,
  gstr1: Gstr1,
  lastDay: IsoDate,
  say: (level: ReturnCheck["level"], text: string, link?: string | null) => void
) {
  const documents = [...gstr1.b2b, ...gstr1.b2cl, ...gstr1.cdnr, ...gstr1.cdnur]
  const codes = [...gstr1.hsnB2b, ...gstr1.hsnB2c]
  for (const { description } of codes.filter((line) => !/^\d{4,8}$/.test(line.hsn))) {
    const document = documents.find(({ document }) =>
      document.lines.some((line) => !/^\d{4,8}$/.test(line.hsn))
    )
    say(
      "error",
      `"${description}" has no HSN or SAC code. The portal refuses a return without it.`,
      document?.document.link ?? null
    )
  }
  for (const series of gstr1.series.filter((entry) => entry.missing > 0))
    say(
      "warning",
      `Between ${series.from} and ${series.to}, ${series.missing} ${series.missing === 1 ? "number belongs" : "numbers belong"} to another month. Check that this is right.`
    )

  const yearStart = startOfFinancialYear(lastDay)
  const [{ turnover }] = await select<{ turnover: number }>(
    workspace,
    sql`select coalesce(greatest(
            sum(l.credit - l.debit) filter (where l.date < ${yearStart}),
            sum(l.credit - l.debit) filter (where l.date >= ${yearStart})), 0)::text as turnover
        from journal_lines l join accounts a on a.id = l.account_id
        where l.org_id = ${orgOf(workspace)} and a.system_key = 'sales'
          and l.date between ${addMonths(yearStart, -12)} and ${lastDay}`,
    ["turnover"]
  )
  if (turnover <= LARGE_TURNOVER) return
  if (codes.some((line) => /^\d{4}$/.test(line.hsn)))
    say(
      "warning",
      "Yearly sales are above ₹5 crore, so HSN codes need at least 6 digits."
    )
  if (gstr1.b2b.length > 0)
    say(
      "warning",
      "Yearly sales are above ₹5 crore, so invoices to businesses need an e-invoice number from the government's site."
    )
}

// ---------- Filing ----------

export type FilingValues = ReturnRequest & { filedOn: IsoDate; reference: string }

/** Remembers that a return was filed on the portal, with its figures, and locks its month. */
export async function markFiled(workspace: Workspace, values: FilingValues) {
  const { tx, access } = workspace
  const { gstin, form, month, filedOn, reference } = values
  checkPlace(workspace, gstin, month)
  if (filedOn > todayInIndia())
    throw new AppError("INVALID", "This day is still to come.", "filedOn")
  const months = await monthsOfReturn(workspace, gstin, month)
  const last = months[months.length - 1]
  if (filedOn <= endOfMonth(`${last}-01`))
    throw new AppError("INVALID", "A return is filed after its time is over.", "filedOn")

  let id: string
  try {
    const figures = await readFigures(workspace, values, months)
    // Every month it covers is filed with it, so that each of them is locked.
    const filed = await tx
      .insert(gstReturns)
      .values(
        months.map((period) => ({
          orgId: orgOf(workspace),
          gstin,
          form,
          period,
          filedOn,
          reference,
          figures,
          filedBy: access.user.id,
        }))
      )
      .returning({ id: gstReturns.id, period: gstReturns.period })
    id = filed.find((row) => row.period === last)!.id
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "This return is already marked as filed.")
  }
  await recordHistory(workspace, {
    action: "gst.filed",
    entityType: "gstReturn",
    entityId: id,
    label: `${form}, ${periodLabel(last, months.length > 1)}, ${gstin}`,
    changes: [
      { field: "Filed on", before: null, after: formatDate(filedOn) },
      { field: "Acknowledgement number", before: null, after: reference },
    ],
  })
}

async function readFigures(
  workspace: Workspace,
  { gstin, form, opening }: ReturnRequest,
  months: TaxMonth[]
): Promise<Record<string, number>> {
  // The locks of the months, held until this transaction ends. See 0008_reports_security.sql.
  for (const month of months)
    await workspace.tx.execute(sql`select pg_advisory_xact_lock(
      gst_lock_key(${orgOf(workspace)}, ${gstin}, ${form}, ${month}))`)
  const prepared = await prepare(workspace, gstin, months, opening)
  const checks = await checkReturn(workspace, gstin, form, months, prepared)
  const error = checks.find((check) => check.level === "error")
  if (error) throw new AppError("CONFLICT", error.text)
  const { gstr1, gstr3b } = prepared
  if (form === "GSTR-1") return totalsOf(gstr1)
  const { payment, reverseChargeCash, sales, opening: before } = gstr3b
  return {
    taxable: sales.taxable,
    igst: sales.igst,
    cgst: sales.cgst,
    sgst: sales.sgst,
    openingIgst: before.igst,
    openingCgst: before.cgst,
    openingSgst: before.sgst,
    cashIgst: payment.cash.igst + reverseChargeCash.igst,
    cashCgst: payment.cash.cgst + reverseChargeCash.cgst,
    cashSgst: payment.cash.sgst + reverseChargeCash.sgst,
    leftIgst: payment.left.igst,
    leftCgst: payment.left.cgst,
    leftSgst: payment.left.sgst,
  }
}

/** Later returns are built on earlier ones, so only the last one can be opened again. */
async function isLast(
  { tx, access }: Workspace,
  gstin: string,
  form: FormName,
  month: TaxMonth
): Promise<boolean> {
  const later = await tx.$count(
    gstReturns,
    and(
      eq(gstReturns.orgId, access.organisation.id),
      eq(gstReturns.gstin, gstin),
      isNull(gstReturns.undoneAt),
      form === "GSTR-1"
        ? and(eq(gstReturns.form, "GSTR-3B"), sql`${gstReturns.period} >= ${month}`)
        : and(eq(gstReturns.form, "GSTR-3B"), sql`${gstReturns.period} > ${month}`)
    )
  )
  return later === 0
}

/** For a return that was marked as filed by mistake. */
export async function undoFiled(workspace: Workspace, id: string, reason: string) {
  const { tx } = workspace
  const [filed] = await tx
    .select()
    .from(gstReturns)
    .where(
      and(
        eq(gstReturns.orgId, orgOf(workspace)),
        eq(gstReturns.id, id),
        isNull(gstReturns.undoneAt)
      )
    )
    .orderBy(desc(gstReturns.id))
  if (!filed) throw notFound("The return")
  if (!(await isLast(workspace, filed.gstin, filed.form, filed.period)))
    throw new AppError("CONFLICT", "A later GSTR-3B builds on this one. Open that first.")
  const months = await monthsOfReturn(workspace, filed.gstin, filed.period)
  const undone = await tx
    .update(gstReturns)
    .set({ undoneAt: new Date() })
    .where(
      and(
        eq(gstReturns.orgId, orgOf(workspace)),
        eq(gstReturns.gstin, filed.gstin),
        eq(gstReturns.form, filed.form),
        inArray(gstReturns.period, months),
        isNull(gstReturns.undoneAt)
      )
    )
    .returning({ id: gstReturns.id })
  if (undone.length === 0)
    throw new AppError("CONFLICT", "This was already opened again.")
  await recordHistory(workspace, {
    action: "gst.reopened",
    entityType: "gstReturn",
    entityId: id,
    label: `${filed.form}, ${formatMonth(filed.period)}, ${filed.gstin}`,
    changes: [{ field: "Reason", before: null, after: reason }],
  })
}

/** The GSTR-1 as a file for the government's offline tool. */
export async function getGstr1File(
  workspace: Workspace,
  gstin: string,
  month: TaxMonth
): Promise<string> {
  checkPlace(workspace, gstin, month)
  const months = await monthsOfReturn(workspace, gstin, month)
  const last = months[months.length - 1]
  const gstr1 = buildGstr1(await outwardOf(workspace, gstin, months))
  await recordExport(
    workspace,
    `GSTR-1, ${periodLabel(last, months.length > 1)}, ${gstin}`,
    "JSON"
  )
  return gstr1File(gstin, last, gstr1)
}
