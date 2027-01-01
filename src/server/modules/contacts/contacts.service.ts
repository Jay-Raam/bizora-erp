import "server-only"
import { and, eq, isNull, or, sql } from "drizzle-orm"
import { stateName } from "@/shared/india"
import { formatMoney } from "@/shared/money"
import { panOf, TDS_KINDS } from "@/shared/tds"
import type { ContactValues } from "@/shared/trade/contact.schema"
import type { Side } from "@/shared/trade/document-kinds"
import { contacts, documents, payments } from "../../db/schema"
import { outerColumn } from "../../db/outer-column"
import type { Permission } from "@/shared/permissions"
import { AppError, notAllowed, notFound } from "../../errors"
import { decrypt, encrypt } from "../../security/crypto"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { whereAllowed, type Workspace } from "../access/workspace"
import {
  listedIn,
  mayChange,
  newList,
  sharesBranch,
  takeTurnsFor,
  type BranchList,
} from "../access/branch-lists"
import { findChanges, recordHistory } from "../history/record"
import { checkPriceList, priceListNames } from "../price-lists/price-lists.service"

const LABELS = {
  name: "Name",
  role: "Kind",
  gstin: "GSTIN",
  state: "State",
  address: "Address",
  email: "Email",
  phone: "Phone",
  termsDays: "Days to pay",
  limit: "Credit limit",
  panEnd: "PAN",
  tds: "TDS",
  priceList: "Price list",
}

type Contact = typeof contacts.$inferSelect

const panContext = (id: string) => `contact-pan:${id}`
/** As a whole only for the tax itself and for whoever may change the contact. */
export const readContactPan = ({
  id,
  gstin,
  pan,
}: Pick<Contact, "id" | "gstin" | "pan">) =>
  panOf(gstin, pan && decrypt(pan, panContext(id)))

const describe = (contact: Contact, lists: Map<string, string>) => ({
  ...contact,
  priceList: contact.priceListId ? (lists.get(contact.priceListId) ?? "") : "",
  panEnd: contact.pan
    ? `Ends in ${readContactPan({ ...contact, gstin: null })!.slice(-4)}`
    : "",
  tds: contact.tdsKind ? TDS_KINDS[contact.tdsKind].label : "",
  state: stateName(contact.stateCode),
  limit: contact.creditLimit === null ? "No limit" : formatMoney(contact.creditLimit),
  role: [contact.isCustomer && "Customer", contact.isVendor && "Vendor"]
    .filter(Boolean)
    .join(" and "),
})

const partyOf = (side: Side) => (side === "sales" ? "customer" : "vendor")

/** Whoever writes papers or payments for one side has to choose from its contacts. */
export const mayReadContacts = (side: Side): Permission[] =>
  side === "sales"
    ? [
        "customer.view",
        "invoice.add",
        "invoice.edit",
        "quote.add",
        "quote.edit",
        "salesOrder.add",
        "salesOrder.edit",
        "deliveryChallan.add",
        "deliveryChallan.edit",
        "receipt.add",
      ]
    : [
        "vendor.view",
        "bill.add",
        "bill.edit",
        "purchaseOrder.add",
        "purchaseOrder.edit",
        "goodsReceipt.add",
        "goodsReceipt.edit",
        "payment.add",
      ]

/** One business can be both, and then a change needs the right for both sides. */
function checkMay(
  workspace: Workspace,
  doing: "add" | "edit" | "delete",
  ...contacts: Pick<Contact, "isCustomer" | "isVendor" | "branchIds">[]
) {
  const { access } = workspace
  const sides: Side[] = [
    ...(contacts.some((contact) => contact.isCustomer) ? (["sales"] as const) : []),
    ...(contacts.some((contact) => contact.isVendor) ? (["purchases"] as const) : []),
  ]
  const lists = contacts.map((contact) => contact.branchIds)
  for (const side of sides) {
    const right: Permission = `${partyOf(side)}.${doing}`
    const allowed = lists.every((list) =>
      list === null ? access.canSomewhere(right) : mayChange(workspace, right, list)
    )
    if (!allowed) throw notAllowed()
  }
}

/** Leave the id out for a new contact. */
export async function saveContact(
  workspace: Workspace,
  id: string | null,
  input: ContactValues
): Promise<string> {
  const { tx, access } = workspace
  const { pan, ...typed } = input
  if (typed.priceListId) await checkPriceList(workspace, typed.priceListId)
  const values = { ...typed, gstin: input.gstin || null }
  const before = id ? await lockContact(workspace, id) : null
  const branchIds = before ? before.branchIds : newList(workspace)
  checkMay(
    workspace,
    before ? "edit" : "add",
    { ...values, branchIds },
    ...(before ? [before] : [])
  )
  await refuseSameGstin(workspace, id, values.gstin, branchIds)
  const [saved] = id
    ? await tx.update(contacts).set(values).where(eq(contacts.id, id)).returning()
    : await tx
        .insert(contacts)
        .values({ ...values, branchIds, orgId: access.organisation.id })
        .returning()
  // Locked to the contact it belongs to, so that it opens nowhere else.
  const [after] =
    pan === undefined || pan === null
      ? [saved]
      : await tx
          .update(contacts)
          .set({ pan: pan === "" ? null : encrypt(pan, panContext(saved.id)) })
          .where(eq(contacts.id, saved.id))
          .returning()
  const lists = await priceListNames(workspace)
  const changes = findChanges(
    LABELS,
    before ? describe(before, lists) : {},
    describe(after, lists)
  )
  if (changes.length > 0) {
    await recordHistory(workspace, {
      action: before ? "contact.changed" : "contact.added",
      entityType: "contact",
      entityId: after.id,
      label: after.name,
      changes,
    })
  }
  return after.id
}

/** Two records for one business in one branch would split what it owes. */
async function refuseSameGstin(
  workspace: Workspace,
  id: string | null,
  gstin: string | null,
  list: BranchList
) {
  const { tx, access } = workspace
  if (!gstin) return
  await takeTurnsFor(workspace, `gstin ${gstin}`)
  const same = await tx
    .select({ id: contacts.id, name: contacts.name })
    .from(contacts)
    .where(
      and(
        eq(contacts.orgId, access.organisation.id),
        eq(contacts.gstin, gstin),
        sharesBranch(contacts.branchIds, list)
      )
    )
  const other = same.find((contact) => contact.id !== id)
  if (!other) return
  throw new AppError("CONFLICT", `${other.name} already has this GSTIN.`, "gstin")
}

export async function setContactClosed(
  workspace: Workspace,
  id: string,
  closed: boolean
) {
  const contact = await lockContact(workspace, id)
  checkMay(workspace, "delete", contact)
  if ((contact.closedAt !== null) === closed) return
  await workspace.tx
    .update(contacts)
    .set({ closedAt: closed ? new Date() : null })
    .where(eq(contacts.id, id))
  await recordHistory(workspace, {
    action: closed ? "contact.closed" : "contact.reopened",
    entityType: "contact",
    entityId: id,
    label: contact.name,
  })
}

async function lockContact({ tx, access }: Workspace, id: string): Promise<Contact> {
  const [contact] = await tx
    .select()
    .from(contacts)
    .where(and(eq(contacts.orgId, access.organisation.id), eq(contacts.id, id)))
    .for("update")
  if (!contact) throw notFound("The contact")
  return contact
}

const hasRole = (side: Side) =>
  side === "sales" ? eq(contacts.isCustomer, true) : eq(contacts.isVendor, true)

/** For writing a document or payment. The contact must be open and have the right role. */
export async function findOpenContact(
  { tx, access }: Workspace,
  id: string,
  side: Side,
  branchId: string
): Promise<Contact> {
  const [contact] = await tx
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.orgId, access.organisation.id),
        eq(contacts.id, id),
        isNull(contacts.closedAt),
        hasRole(side),
        listedIn(contacts.branchIds, branchId)
      )
    )
    .for("share")
  if (!contact) throw notFound(side === "sales" ? "The customer" : "The vendor")
  return contact
}

/**
 * Refuses an invoice, or goods sent before one, over the credit limit of a customer. What they owe in branches that
 * this person cannot see counts too, so the database adds it up.
 */
export async function checkCreditLimit(
  workspace: Workspace,
  contactId: string,
  amount: number
) {
  const { tx } = workspace
  const [contact] = await tx
    .select({ name: contacts.name, limit: contacts.creditLimit })
    .from(contacts)
    .where(eq(contacts.id, contactId))
  if (!contact || contact.limit === null) return
  // Two invoices at the same moment must not both fit.
  await takeTurnsFor(workspace, `credit ${contactId}`)
  const { rows } = await tx.execute<{ owes: string }>(
    sql`select customer_owes(${contactId}) as owes`
  )
  const owes = Number(rows[0].owes)
  if (owes + amount <= contact.limit) return
  throw new AppError(
    "CONFLICT",
    `${contact.name} may owe ${formatMoney(contact.limit)} at most. They owe ${formatMoney(Math.max(owes, 0))} now, and this adds ${formatMoney(amount)}. Record a payment first, or raise the limit on the customer's page.`
  )
}

// ---------- Reading ----------

export type ContactSort = "name" | "owed"

const sideFacts = (side: Side) =>
  side === "sales"
    ? { kind: "invoice", note: "creditNote", payment: "received", right: "invoice.view" }
    : { kind: "bill", note: "debitNote", payment: "paid", right: "bill.view" }

/** What a contact owes us, or we owe them, less advances and notes that are not used yet. */
function owed(workspace: Workspace, side: Side) {
  const { kind, note, payment, right } = sideFacts(side)
  const permission = right as "invoice.view" | "bill.view"
  const inDocuments = whereAllowed(workspace, permission, documents.branchId) ?? sql`true`
  const inPayments = whereAllowed(workspace, permission, payments.branchId) ?? sql`true`
  return sql<number>`(
    coalesce((select sum(case when ${documents.kind} = ${kind}
        then ${documents.total} - ${documents.settled} else ${documents.settled} - ${documents.total} end)
      from ${documents} where ${documents.orgId} = ${outerColumn(contacts.orgId)} and ${documents.contactId} = ${outerColumn(contacts.id)}
        and ${documents.status} = 'open' and ${documents.kind} in (${kind}, ${note}) and ${inDocuments}), 0)
    - coalesce((select sum(${payments.amount} - ${payments.used})
      from ${payments} where ${payments.orgId} = ${outerColumn(contacts.orgId)} and ${payments.contactId} = ${outerColumn(contacts.id)}
        and ${payments.status} = 'posted' and ${payments.kind} = ${payment} and ${inPayments}), 0)
  )::bigint`.mapWith(Number)
}

const listFields = {
  id: contacts.id,
  name: contacts.name,
  gstin: contacts.gstin,
  stateCode: contacts.stateCode,
  email: contacts.email,
  phone: contacts.phone,
  closedAt: contacts.closedAt,
}

export async function listContacts(
  workspace: Workspace,
  request: PageRequest<ContactSort> & { side: Side; closed?: boolean | null }
) {
  const { tx, access } = workspace
  if (!mayReadContacts(request.side).some((right) => access.canSomewhere(right)))
    throw notAllowed()
  const owes = owed(workspace, request.side)
  const sort: Record<ContactSort, SortColumn> = {
    name: { column: contacts.name, type: "text" },
    owed: { column: owes, type: "bigint" },
  }
  const page = pageAfter(request, sort, contacts.id, { field: "name", descending: false })
  const matches = and(
    eq(contacts.orgId, access.organisation.id),
    hasRole(request.side),
    request.closed ? sql`${contacts.closedAt} is not null` : isNull(contacts.closedAt),
    request.search
      ? or(
          contains(contacts.name, request.search),
          contains(sql`coalesce(${contacts.gstin}, '')`, request.search),
          contains(contacts.phone, request.search)
        )
      : undefined
  )
  const total = await tx.$count(contacts, matches)
  const rows = await tx
    .select({ ...listFields, owed: owes, sortValue: page.sortValue })
    .from(contacts)
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

export async function getContact(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [contact] = await tx
    .select({
      ...listFields,
      isCustomer: contacts.isCustomer,
      isVendor: contacts.isVendor,
      address: contacts.address,
      termsDays: contacts.termsDays,
      creditLimit: contacts.creditLimit,
      pan: contacts.pan,
      tdsKind: contacts.tdsKind,
      priceListId: contacts.priceListId,
      owesUs: owed(workspace, "sales"),
      weOwe: owed(workspace, "purchases"),
    })
    .from(contacts)
    .where(and(eq(contacts.orgId, access.organisation.id), eq(contacts.id, id)))
  const mayRead =
    contact &&
    ((contact.isCustomer && access.canSomewhere("customer.view")) ||
      (contact.isVendor && access.canSomewhere("vendor.view")) ||
      // A form that starts from a contact, such as a new invoice for them.
      mayReadContacts("sales").some(
        (right) => contact.isCustomer && access.canSomewhere(right)
      ) ||
      mayReadContacts("purchases").some(
        (right) => contact.isVendor && access.canSomewhere(right)
      ))
  if (!mayRead) throw notFound("The contact")
  const pan = readContactPan(contact)
  const mayChangeIt =
    access.canSomewhere("vendor.edit") || access.canSomewhere("customer.edit")
  const priceList = contact.priceListId
    ? ((await priceListNames(workspace)).get(contact.priceListId) ?? null)
    : null
  return { ...contact, priceList, hasPan: pan !== null, pan: mayChangeIt ? pan : null }
}
