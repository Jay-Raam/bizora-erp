import "server-only"
import { eq, sql } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import type { Paise } from "@/shared/money"
import { NO_TDS, tdsPeriod, workOutTds, type TdsKind } from "@/shared/tds"
import { contacts, documents } from "../../db/schema"
import { takeTurnsFor } from "../access/branch-lists"
import type { Workspace } from "../access/workspace"
import { readContactPan } from "../contacts/contacts.service"

/** The tax held back from a bill. It depends on the other bills of the vendor, see shared/tds.ts. */

type Bill = {
  contactId: string
  date: IsoDate
  tdsKind: TdsKind | null
  taxable: Paise
  total: Paise
}

const findVendor = async ({ tx }: Workspace, id: string) =>
  (await tx.select().from(contacts).where(eq(contacts.id, id)))[0]

/** What was chosen on the bill, or else what is usual for the vendor. */
export async function tdsKindOf(
  workspace: Workspace,
  { contactId, tdsKind }: { contactId: string; tdsKind?: TdsKind | null }
): Promise<TdsKind | null> {
  if (tdsKind !== undefined) return tdsKind
  return (await findVendor(workspace, contactId))?.tdsKind ?? null
}

/** `ownId` is the bill itself, whose old version must not count. */
export async function findTds(workspace: Workspace, bill: Bill, ownId: string | null) {
  const { contactId, date, tdsKind, taxable, total } = bill
  const row = ({ base, rate, tax }: typeof NO_TDS) => ({
    tdsKind,
    tdsBase: base,
    tdsRate: rate,
    tds: tax,
  })
  if (!tdsKind) return row(NO_TDS)
  // Two bills at the same moment must not both miss the limit that they cross together.
  await takeTurnsFor(workspace, `tds ${contactId}`)
  const vendor = await findVendor(workspace, contactId)
  const { from, to } = tdsPeriod(tdsKind, date)
  // Bills of branches that this person cannot see count too, so the database adds them up.
  const { rows } = await workspace.tx.execute<{ amount: string; taxed: string }>(
    sql`select * from vendor_tds_before(${contactId}, ${tdsKind}, ${from}, ${to}, ${ownId})`
  )
  const before = { amount: Number(rows[0].amount), taxed: Number(rows[0].taxed) }
  const pan = readContactPan(vendor)
  return row(workOutTds(tdsKind, { amount: taxable, total, pan }, before))
}

/** Works it out again for a draft that is issued now, and keeps it. */
export async function updateTds(
  workspace: Workspace,
  draft: typeof documents.$inferSelect
) {
  const tds = await findTds(workspace, draft, draft.id)
  if (
    tds.tds !== draft.tds ||
    tds.tdsBase !== draft.tdsBase ||
    tds.tdsRate !== draft.tdsRate
  )
    await workspace.tx.update(documents).set(tds).where(eq(documents.id, draft.id))
  return tds
}
