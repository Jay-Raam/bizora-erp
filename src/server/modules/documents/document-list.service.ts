import "server-only"
import { and, eq, gte, lt, sql, type SQL } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import type { Permission } from "@/shared/permissions"
import type { DocumentKind } from "@/shared/trade/document-kinds"
import { hasParts } from "@/shared/trade/order-parts"
import {
  accounts,
  branches,
  contacts,
  deductions,
  documents,
  payments,
  settlements,
  users,
} from "../../db/schema"
import { outerColumn } from "../../db/outer-column"
import { notAllowed, notFound } from "../../errors"
import {
  countRows,
  pageAfter,
  searchPattern,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { whereAllowed, type Workspace } from "../access/workspace"
import { quantitiesTakenBack } from "./documents.service"
import { listBillCosts } from "../stock/extra-costs.service"
import { loadLines, stockLines } from "./posting"
import { leftOnOrders } from "./parts"
import { editLock } from "./revising"

export const DOCUMENT_VIEWS = [
  "all",
  "draft",
  "approval",
  "open",
  "overdue",
  "paid",
  "closed",
  "cancelled",
] as const
export type DocumentView = (typeof DOCUMENT_VIEWS)[number]
export type DocumentSort = "date" | "dueDate" | "contact" | "total" | "number"

const readRight = (kind: DocumentKind): Permission => `${kind}.view`

const SORT: Record<DocumentSort, SortColumn> = {
  date: { column: documents.date, type: "date" },
  dueDate: { column: documents.dueDate, type: "date" },
  contact: { column: contacts.name, type: "text" },
  total: { column: documents.total, type: "bigint" },
  number: { column: sql`coalesce(${documents.number}, '')`, type: "text" },
}

const isOpen = eq(documents.status, "open")
const isPaid = gte(documents.settled, documents.total)

function matchView(view: DocumentView, today: IsoDate): SQL | undefined {
  switch (view) {
    case "all":
      return sql`${documents.status} <> 'discarded'`
    case "open":
      return and(isOpen, lt(documents.settled, documents.total))
    case "overdue":
      return and(
        isOpen,
        lt(documents.settled, documents.total),
        lt(documents.dueDate, today)
      )
    case "paid":
      return and(isOpen, isPaid)
    default:
      return eq(documents.status, view)
  }
}

const listFields = {
  id: documents.id,
  kind: sql<DocumentKind>`${documents.kind}`,
  number: documents.number,
  reference: documents.reference,
  date: documents.date,
  dueDate: documents.dueDate,
  contactId: documents.contactId,
  contact: contacts.name,
  branch: branches.name,
  total: documents.total,
  settled: documents.settled,
  tds: documents.tds,
  /** Closed, at least in part, because the money will never come. */
  lost: sql<boolean>`exists (select 1 from deductions x where x.document_id = ${outerColumn(documents.id)}
    and x.kind = 'badDebt' and x.cancelled_at is null)`,
  status: documents.status,
}

export async function listDocuments(
  workspace: Workspace,
  request: PageRequest<DocumentSort> & {
    kind: DocumentKind
    view?: DocumentView | null
    contactId?: string | null
    today: IsoDate
  }
) {
  const { tx, access } = workspace
  checkMayRead(workspace, request.kind)
  const page = pageAfter(request, SORT, documents.id, { field: "date", descending: true })
  const matches = and(
    eq(documents.orgId, access.organisation.id),
    eq(documents.kind, request.kind),
    whereAllowed(workspace, readRight(request.kind), documents.branchId),
    matchView(request.view ?? "all", request.today),
    request.contactId ? eq(documents.contactId, request.contactId) : undefined,
    request.search?.trim()
      ? sql`${documents.id} in (select find_documents(${request.kind}, ${searchPattern(request.search)}))`
      : undefined
  )
  const total = await countRows(tx, documents, matches)
  const [{ open }] = await tx
    .select({
      open: sql<number>`coalesce(sum(${documents.total} - ${documents.settled}), 0)::bigint`.mapWith(
        Number
      ),
    })
    .from(documents)
    // Written as in the index of what is still to be paid.
    .where(
      and(
        matches,
        sql`${documents.status} = 'open' and ${documents.settled} < ${documents.total}`
      )
    )
  const rows = await tx
    .select({ ...listFields, sortValue: page.sortValue })
    .from(documents)
    .innerJoin(contacts, eq(contacts.id, documents.contactId))
    .innerJoin(branches, eq(branches.id, documents.branchId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return { ...page.finish(rows, total), open }
}

function checkMayRead({ access }: Workspace, kind: DocumentKind) {
  const right = readRight(kind)
  const mayRead =
    access.canEverywhere(right) ||
    access.branches.some((branch) => access.can(right, branch.id))
  if (!mayRead) throw notAllowed()
}

export async function getDocument(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [found] = await tx
    .select({
      document: documents,
      ...listFields,
      createdBy: users.name,
      contactEmail: contacts.email,
      contactPhone: contacts.phone,
    })
    .from(documents)
    .innerJoin(contacts, eq(contacts.id, documents.contactId))
    .innerJoin(branches, eq(branches.id, documents.branchId))
    .leftJoin(users, eq(users.id, documents.createdBy))
    .where(and(eq(documents.orgId, access.organisation.id), eq(documents.id, id)))
  if (!found || !access.can(readRight(found.kind), found.document.branchId))
    throw notFound("The document")
  const { document, ...row } = found

  const lines = await loadLines(workspace, id)
  const taken = await quantitiesTakenBack(workspace, id)
  const open = hasParts(row.kind) ? await leftOnOrders(workspace, [id]) : null
  const costAccounts = lines.some((line) => line.accountId)
    ? await tx
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .where(eq(accounts.orgId, access.organisation.id))
    : []
  return {
    ...document,
    ...row,
    createdBy: row.createdBy ?? "Someone who left",
    lines: lines.map((line) => ({
      ...line,
      account: costAccounts.find((entry) => entry.id === line.accountId)?.name ?? null,
      left: open?.get(line.id)?.quantity ?? line.quantity - (taken.get(line.id) ?? 0),
    })),
    settledBy: await settledWith(workspace, id),
    costs: row.kind === "bill" ? await listBillCosts(workspace, id) : [],
    /** Freight can only go on goods that are counted. */
    hasGoods: row.kind === "bill" && (await stockLines(workspace, lines)).length > 0,
    edit: await editLock(workspace, document),
    changeWaiting: document.pendingChange !== null,
    source: document.sourceId ? await findLink(workspace, document.sourceId) : null,
    madeFrom: await tx
      .select(linkFields)
      .from(documents)
      .where(
        and(
          eq(documents.sourceId, id),
          sql`${documents.status} not in ('cancelled', 'discarded')`
        )
      )
      .orderBy(documents.id),
  }
}

const linkFields = {
  id: documents.id,
  kind: sql<DocumentKind>`${documents.kind}`,
  number: documents.number,
  status: documents.status,
  total: documents.total,
}

async function findLink({ tx }: Workspace, id: string) {
  const [link] = await tx.select(linkFields).from(documents).where(eq(documents.id, id))
  return link ?? null
}

/** Payments and notes that were used for this document, or that this note was used for. */
async function settledWith({ tx }: Workspace, id: string) {
  const { rows } = await tx.execute<{
    id: string
    type: string
    linkId: string
    number: string
    date: string
    amount: number
  }>(sql`
    select s.id, 'payment' as type, p.id as "linkId", p.number, p.date::text as date, s.amount::float8 as amount
      from ${settlements} s join ${payments} p on p.id = s.payment_id
      where s.document_id = ${id} and s.undone_at is null
    union all
    select s.id, d.kind, d.id, d.number, d.date::text, s.amount::float8
      from ${settlements} s join ${documents} d
        on d.id = case when s.document_id = ${id} then s.note_id else s.document_id end
      where (s.document_id = ${id} or s.note_id = ${id}) and s.undone_at is null
        and s.note_id is not null
    union all
    select s.id, x.kind, x.id, '', x.date::text, s.amount::float8
      from ${settlements} s join ${deductions} x on x.id = s.deduction_id
      where s.document_id = ${id} and s.undone_at is null
    order by 1`)
  return rows
}
