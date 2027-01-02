import "server-only"
import { and, eq, inArray, isNull } from "drizzle-orm"
import { readDay, startOfFinancialYear, todayInIndia, type IsoDate } from "@/shared/dates"
import { PARTY_STATES } from "@/shared/india"
import {
  headingOf,
  IMPORTS,
  MAX_IMPORT_ROWS,
  readRows,
  type ImportKind,
  type ImportRow,
} from "@/shared/imports/import"
import { formatMoney, parseQuantity, parseRupees, sum } from "@/shared/money"
import { journalSchema } from "@/shared/accounting/journal.schema"
import { contactSchema } from "@/shared/trade/contact.schema"
import { UNITS } from "@/shared/trade/document-kinds"
import { adjustmentSchema } from "@/shared/trade/document.schema"
import { itemSchema } from "@/shared/trade/item.schema"
import { parsePercent } from "@/shared/typed-numbers"
import type { z } from "zod"
import { accounts, items } from "../../db/schema"
import { AppError, notAllowed } from "../../errors"
import { listedIn } from "../access/branch-lists"
import type { Workspace } from "../access/workspace"
import { saveContact } from "../contacts/contacts.service"
import { saveItem } from "../items/items.service"
import { saveJournal, submitJournal } from "../journals/journals.service"
import { adjustStock } from "../stock/adjustments.service"

export type ImportProblem = { line: number; column: string; message: string }

export type ImportRequest = {
  kind: ImportKind
  table: string[][]
  /** False only checks, and saves nothing. */
  save: boolean
  /** Only for opening stock and balances. */
  branchId: string | null
  date: IsoDate | null
  /** Where opening stock is booked against, such as the owner's capital. */
  accountId: string | null
}

export type ImportReport = {
  rows: number
  problems: ImportProblem[]
  saved: boolean
  /** Stock and balances can wait for somebody's approval. */
  waiting: boolean
}

/** Undoes what a check did, without failing the request. */
class Undo extends Error {}

/** All rows come in together, or none of them. */
export async function runImport(
  workspace: Workspace,
  request: ImportRequest
): Promise<ImportReport> {
  const { kind, table, save } = request
  const { access } = workspace
  if (!access.canSomewhere(IMPORTS[kind].right)) throw notAllowed()
  const read = readRows(kind, table)
  if ("problem" in read)
    return report(0, [{ line: 1, column: "", message: read.problem }])
  const { rows } = read
  if (rows.length > MAX_IMPORT_ROWS)
    throw new AppError("INVALID", `Use ${MAX_IMPORT_ROWS} rows at most. Split the file.`)

  const problems: ImportProblem[] = []
  let waiting = false
  try {
    // A savepoint: everything inside it can be taken back.
    await workspace.tx.transaction(async (tx) => {
      const inside = { ...workspace, tx }
      if (kind === "openingStock")
        waiting = await openingStock(inside, rows, request, problems)
      else if (kind === "openingBalances")
        waiting = await openingBalances(inside, rows, request, problems)
      else await records(inside, kind, rows, problems)
      if (!save || problems.length > 0) throw new Undo()
    })
  } catch (error) {
    if (!(error instanceof Undo)) throw error
  }
  const saved = save && problems.length === 0
  return { ...report(rows.length, problems), saved, waiting: saved && waiting }
}

const report = (rows: number, problems: ImportProblem[]): ImportReport => ({
  rows,
  problems,
  saved: false,
  waiting: false,
})

// ---------- Customers, vendors and items ----------

async function records(
  workspace: Workspace,
  kind: "customers" | "vendors" | "items",
  rows: ImportRow[],
  problems: ImportProblem[]
) {
  for (const row of rows) {
    const read = kind === "items" ? readItem(row) : readContact(row, kind)
    if ("problems" in read) {
      problems.push(...read.problems)
      continue
    }
    await attempt(workspace, kind, row.line, problems, async (inside) => {
      if (kind === "items") await saveItem(inside, null, read.values as never)
      else await saveContact(inside, null, read.values as never)
    })
  }
}

/** One row in a savepoint of its own, so that a refused row does not stop the check of the next. */
async function attempt(
  workspace: Workspace,
  kind: ImportKind,
  line: number,
  problems: ImportProblem[],
  work: (inside: Workspace) => Promise<void>
) {
  try {
    await workspace.tx.transaction((tx) => work({ ...workspace, tx }))
  } catch (error) {
    if (!(error instanceof AppError)) throw error
    problems.push({
      line,
      column: error.field ? headingOf(kind, error.field) : "",
      message: error.message,
    })
  }
}

type Read<Values> = { values: Values } | { problems: ImportProblem[] }

/** Runs the form's own rules, and names the column each complaint is about. */
function checked<Schema extends z.ZodType>(
  kind: ImportKind,
  schema: Schema,
  line: number,
  values: unknown
): Read<z.output<Schema>> {
  const result = schema.safeParse(values)
  if (result.success) return { values: result.data }
  return {
    problems: result.error.issues.map((issue) => ({
      line,
      // The form calls the state's column by its code.
      column: headingOf(
        kind,
        String(issue.path[0] ?? "").replace(/^stateCode$/, "state")
      ),
      message: issue.message,
    })),
  }
}

const findState = (text: string) =>
  PARTY_STATES.find(
    (state) =>
      state.code === text.padStart(2, "0") ||
      state.name.toLowerCase() === text.toLowerCase()
  )?.code

/** "" stays nothing, and anything that is no number stays as it was, for the form's rule to refuse. */
const numberOr = (text: string, parse: (text: string) => number | null, blank = 0) =>
  text === "" ? blank : (parse(text) ?? Number.NaN)

function readContact({ line, values }: ImportRow, kind: "customers" | "vendors") {
  const gstin = values.gstin.toUpperCase()
  return checked(kind, contactSchema, line, {
    name: values.name,
    isCustomer: kind === "customers",
    isVendor: kind === "vendors",
    gstin,
    stateCode: values.state ? (findState(values.state) ?? "") : gstin.slice(0, 2),
    address: values.address,
    email: values.email,
    phone: values.phone,
    termsDays: numberOr(values.termsDays, Number, 30),
  })
}

const YES = ["yes", "y", "true", "1"]

function readItem({ line, values }: ImportRow) {
  const kind = values.kind.toLowerCase().startsWith("serv") ? "service" : "goods"
  const gstRate = parsePercent(values.gstRate.replace("%", ""))
  return checked("items", itemSchema, line, {
    code: values.code,
    name: values.name,
    kind,
    unit: UNITS.find((unit) => unit === values.unit.toLowerCase()) ?? values.unit,
    // A spreadsheet drops the first 0 of codes such as 0401.
    hsn: /^(\d{3}|\d{5}|\d{7})$/.test(values.hsn) ? `0${values.hsn}` : values.hsn,
    packUnit: values.packUnit.toLowerCase(),
    packSize:
      values.packSize === "" ? null : (parseQuantity(values.packSize) ?? Number.NaN),
    barcode: values.barcode,
    saleRate: numberOr(values.saleRate, parseRupees),
    purchaseRate: numberOr(values.purchaseRate, parseRupees),
    tracksStock:
      kind === "goods" &&
      (values.tracksStock === "" || YES.includes(values.tracksStock.toLowerCase())),
    reorderLevel: numberOr(values.reorderLevel, parseQuantity),
    gstRate: gstRate ?? Number.NaN,
    // From the start of the books' year, so that earlier papers of this year find the rate.
    gstFrom: startOfFinancialYear(todayInIndia()),
  })
}

// ---------- What is there on the first day ----------

function needed(request: ImportRequest) {
  const { branchId, date } = request
  if (!branchId) throw new AppError("INVALID", "Choose a branch.", "branchId")
  if (!date) throw new AppError("INVALID", "Choose a date.", "date")
  return { branchId, date }
}

async function openingStock(
  workspace: Workspace,
  rows: ImportRow[],
  request: ImportRequest,
  problems: ImportProblem[]
): Promise<boolean> {
  const { tx, access } = workspace
  const { branchId, date } = needed(request)
  const found = await tx
    .select()
    .from(items)
    .where(
      and(
        eq(items.orgId, access.organisation.id),
        inArray(
          items.code,
          rows.map((row) => row.values.code)
        ),
        isNull(items.closedAt),
        listedIn(items.branchIds, branchId)
      )
    )
  const seen = new Set<string>()
  const lines = rows.flatMap(({ line, values }) => {
    const item = found.find((one) => one.code === values.code)
    const quantity = parseQuantity(values.quantity)
    const unitCost = parseRupees(values.cost)
    const refuse = (column: string, message: string) => {
      problems.push({ line, column: headingOf("openingStock", column), message })
    }
    if (!item) refuse("code", "This branch has no item with this code.")
    else if (!item.tracksStock) refuse("code", "Stock of this item is not counted.")
    const expiresOn = values.expiresOn ? readDay(values.expiresOn) : null
    const place = `${values.code} ${values.batch.toLowerCase()}`
    if (seen.has(place)) refuse("code", "This item is listed twice.")
    seen.add(place)
    if (item?.tracksBatches && !values.batch) refuse("batch", "Enter the batch number.")
    if (values.expiresOn && !expiresOn) refuse("expiresOn", "Write it as 31/12/2027.")
    if (quantity === null || quantity <= 0)
      refuse("quantity", "Enter a quantity above 0.")
    if (unitCost === null) refuse("cost", "Enter a cost.")
    return item && quantity !== null && unitCost !== null
      ? [{ itemId: item.id, quantity, unitCost, batch: values.batch, expiresOn }]
      : []
  })
  if (problems.length > 0) return false
  const values = checked("openingStock", adjustmentSchema, 1, {
    branchId,
    date,
    reason: "Opening stock",
    accountId: request.accountId,
    lines,
  })
  if ("problems" in values) {
    problems.push(...values.problems)
    return false
  }
  let waiting = false
  await attempt(workspace, "openingStock", 1, problems, async (inside) => {
    waiting = (await adjustStock(inside, values.values)).status === "approval"
  })
  return waiting
}

async function openingBalances(
  workspace: Workspace,
  rows: ImportRow[],
  request: ImportRequest,
  problems: ImportProblem[]
): Promise<boolean> {
  const { tx, access } = workspace
  const { branchId, date } = needed(request)
  const open = await tx
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.orgId, access.organisation.id),
        isNull(accounts.closedAt),
        listedIn(accounts.branchIds, branchId)
      )
    )
  const lines = rows.flatMap(({ line, values }) => {
    const wanted = values.account.toLowerCase()
    const account = open.find(
      (one) => one.code.toLowerCase() === wanted || one.name.toLowerCase() === wanted
    )
    const debit = numberOr(values.debit, parseRupees)
    const credit = numberOr(values.credit, parseRupees)
    const refuse = (column: string, message: string) => {
      problems.push({ line, column: headingOf("openingBalances", column), message })
    }
    if (!account) refuse("account", "There is no open account with this name or code.")
    if (Number.isNaN(debit)) refuse("debit", "Use a number, such as 1500.50.")
    if (Number.isNaN(credit)) refuse("credit", "Use a number, such as 1500.50.")
    else if (debit > 0 === credit > 0)
      refuse("debit", "Fill in either a debit or a credit.")
    return account ? [{ accountId: account.id, debit, credit, note: "" }] : []
  })
  if (problems.length > 0) return false
  const difference =
    sum(lines.map((line) => line.debit)) - sum(lines.map((line) => line.credit))
  if (difference !== 0) {
    const short = difference > 0 ? "credit" : "debit"
    problems.push({
      line: 1,
      column: "",
      message: `The file does not balance: ${formatMoney(Math.abs(difference))} more is needed as ${short}. Add it as a row for Owner's capital.`,
    })
    return false
  }
  const values = checked("openingBalances", journalSchema, 1, {
    branchId,
    date,
    memo: "Opening balances",
    lines,
  })
  if ("problems" in values) {
    problems.push(...values.problems)
    return false
  }
  let waiting = false
  await attempt(workspace, "openingBalances", 1, problems, async (inside) => {
    const id = await saveJournal(inside, null, values.values)
    waiting = (await submitJournal(inside, id)) === "approval"
  })
  return waiting
}
