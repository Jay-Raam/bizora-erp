import "server-only"
import { and, eq, sql } from "drizzle-orm"
import { addDays, formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { dueOn, EVERY_LABELS, type RecurringValues } from "@/shared/trade/recurring"
import { branches, contacts, documents, recurringInvoices } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import {
  countRows,
  pageAfter,
  searchPattern,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { whereAllowed, type Workspace } from "../access/workspace"
import { findOpenContact } from "../contacts/contacts.service"
import { saveDocument } from "../documents/documents.service"
import { loadLines } from "../documents/posting"
import { recordHistory } from "../history/record"

type Schedule = typeof recurringInvoices.$inferSelect

/** So that a job that was off for a long time does not fill the list in one go. */
const MOST_AT_ONCE = 12

/** Copies the invoice from now on, on the days chosen. A day that has come is done at once. */
export async function setRecurring(
  workspace: Workspace,
  sourceId: string,
  values: RecurringValues
): Promise<string> {
  const { tx, access } = workspace
  const source = await findSource(workspace, sourceId)
  if (!access.can("invoice.add", source.branchId)) throw notAllowed()
  if (source.status !== "open" && source.status !== "closed")
    throw new AppError("CONFLICT", "Only an issued invoice can be repeated.")
  if (values.startsOn < addDays(todayInIndia(), -31)) {
    throw new AppError(
      "INVALID",
      "Choose a first day within the last month, or later.",
      "startsOn"
    )
  }
  const row = {
    ...values,
    made: 0,
    nextOn: values.startsOn,
    active: true,
    problem: "",
    createdBy: access.user.id,
  }
  const [schedule] = await tx
    .insert(recurringInvoices)
    .values({
      ...row,
      orgId: access.organisation.id,
      branchId: source.branchId,
      sourceId,
    })
    .onConflictDoUpdate({
      target: [recurringInvoices.orgId, recurringInvoices.sourceId],
      set: row,
    })
    .returning()
  await record(workspace, source, "repeated", [
    { field: "How often", before: null, after: EVERY_LABELS[values.every] },
    { field: "First draft", before: null, after: formatDate(values.startsOn) },
  ])
  await writeDue(workspace, schedule.id, todayInIndia())
  return schedule.id
}

export async function stopRecurring(workspace: Workspace, id: string) {
  const schedule = await lockSchedule(workspace, id)
  if (!schedule || !workspace.access.can("invoice.add", schedule.branchId))
    throw notFound("The repeating invoice")
  await workspace.tx
    .update(recurringInvoices)
    .set({ active: false })
    .where(eq(recurringInvoices.id, id))
  const source = await findSource(workspace, schedule.sourceId)
  await record(workspace, source, "stoppedRepeating")
}

/** Writes the drafts of one schedule that are due by today. */
export async function writeDue(workspace: Workspace, id: string, today: IsoDate) {
  const schedule = await lockSchedule(workspace, id)
  if (!schedule?.active) return
  let { made, nextOn, lastId } = schedule
  let active: boolean = schedule.active
  for (let count = 0; active && nextOn <= today && count < MOST_AT_ONCE; count++) {
    const source = await findSource(workspace, schedule.sourceId)
    // A cancelled invoice was a mistake, so it is not copied any more.
    if (source.status === "cancelled") {
      active = false
      break
    }
    lastId = await copy(workspace, source, nextOn)
    made += 1
    nextOn = dueOn(schedule.startsOn, schedule.every, made)
    if (schedule.endsOn && nextOn > schedule.endsOn) active = false
  }
  await workspace.tx
    .update(recurringInvoices)
    .set({ made, nextOn, lastId, active, problem: "" })
    .where(eq(recurringInvoices.id, id))
}

/** A draft like the first invoice, dated on its day. Rates of GST are those of that day. */
async function copy(
  workspace: Workspace,
  source: typeof documents.$inferSelect,
  date: IsoDate
) {
  const contact = await findOpenContact(
    workspace,
    source.contactId,
    "sales",
    source.branchId
  )
  const lines = await loadLines(workspace, source.id)
  return saveDocument(workspace, "invoice", null, {
    ...source,
    date,
    dueDate: addDays(date, contact.termsDays),
    reference: "",
    lines,
  })
}

async function findSource({ tx, access }: Workspace, id: string) {
  const [source] = await tx
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.orgId, access.organisation.id),
        eq(documents.id, id),
        eq(documents.kind, "invoice")
      )
    )
  if (!source || !access.can("invoice.view", source.branchId))
    throw notFound("The invoice")
  return source
}

async function lockSchedule(
  { tx, access }: Workspace,
  id: string
): Promise<Schedule | undefined> {
  const [schedule] = await tx
    .select()
    .from(recurringInvoices)
    .where(
      and(
        eq(recurringInvoices.orgId, access.organisation.id),
        eq(recurringInvoices.id, id)
      )
    )
    .for("update")
  return schedule
}

async function record(
  workspace: Workspace,
  source: typeof documents.$inferSelect,
  action: string,
  changes: { field: string; before: null; after: string }[] = []
) {
  await recordHistory(workspace, {
    action: `invoice.${action}`,
    entityType: "invoice",
    entityId: source.id,
    label: source.number!,
    branchId: source.branchId,
    changes,
  })
}

// ---------- Reading ----------

export type RecurringSort = "nextOn" | "contact"

const SORT: Record<RecurringSort, SortColumn> = {
  nextOn: { column: recurringInvoices.nextOn, type: "date" },
  contact: { column: contacts.name, type: "text" },
}

const listFields = {
  id: recurringInvoices.id,
  sourceId: recurringInvoices.sourceId,
  number: sql<string>`${documents.number}`,
  contact: contacts.name,
  branch: branches.name,
  total: documents.total,
  every: recurringInvoices.every,
  nextOn: recurringInvoices.nextOn,
  endsOn: recurringInvoices.endsOn,
  active: recurringInvoices.active,
  lastId: recurringInvoices.lastId,
  problem: recurringInvoices.problem,
}

export async function listRecurring(
  workspace: Workspace,
  request: PageRequest<RecurringSort> & { sourceId?: string | null }
) {
  const { tx, access } = workspace
  const page = pageAfter(request, SORT, recurringInvoices.id, {
    field: "nextOn",
    descending: false,
  })
  const search = request.search?.trim()
  const matches = and(
    eq(recurringInvoices.orgId, access.organisation.id),
    whereAllowed(workspace, "invoice.view", recurringInvoices.branchId),
    request.sourceId ? eq(recurringInvoices.sourceId, request.sourceId) : undefined,
    search
      ? sql`${recurringInvoices.sourceId} in (
          select d.id from documents d join contacts c on c.org_id = d.org_id and c.id = d.contact_id
          where c.name ilike ${searchPattern(search)} or d.number ilike ${searchPattern(search)})`
      : undefined
  )
  const total = await countRows(tx, recurringInvoices, matches)
  const rows = await tx
    .select({ ...listFields, sortValue: page.sortValue })
    .from(recurringInvoices)
    .innerJoin(documents, eq(documents.id, recurringInvoices.sourceId))
    .innerJoin(contacts, eq(contacts.id, documents.contactId))
    .innerJoin(branches, eq(branches.id, recurringInvoices.branchId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}
