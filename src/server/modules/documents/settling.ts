import "server-only"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { formatMoney, type Paise } from "@/shared/money"
import { documents, settlements } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"

export type Document = typeof documents.$inferSelect

/**
 * Locks every document an action needs, in one go and in the order of their ids. Two people
 * paying the same invoice wait for each other here, and never in a circle.
 */
export async function lockDocuments(
  { tx, access }: Workspace,
  ids: string[]
): Promise<Map<string, Document>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const found = await tx
    .select()
    .from(documents)
    .where(
      and(eq(documents.orgId, access.organisation.id), inArray(documents.id, wanted))
    )
    .orderBy(documents.id)
    .for("update")
  if (found.length !== wanted.length) throw notFound("The document")
  return new Map(found.map((document) => [document.id, document]))
}

type Source = { paymentId: string } | { noteId: string }

/** Uses money or a note for an invoice or bill. Everything involved must be locked already. */
export async function settle(
  { tx, access }: Workspace,
  document: Document,
  source: Source | { deductionId: string },
  amount: Paise
) {
  const open = document.total - document.settled
  if (document.status !== "open")
    throw new AppError("CONFLICT", `${document.number ?? "This document"} is not open.`)
  if (amount > open) {
    throw new AppError(
      "CONFLICT",
      `Only ${formatMoney(open)} is still open on ${document.number}.`
    )
  }
  await tx
    .insert(settlements)
    .values({ orgId: access.organisation.id, documentId: document.id, amount, ...source })
  await addSettled(tx, document.id, amount)
  document.settled += amount
}

/** The invoices or bills a payment or note is used for. */
export async function settledBy({ tx }: Workspace, source: Source) {
  return tx
    .select()
    .from(settlements)
    .where(
      and(
        "paymentId" in source
          ? eq(settlements.paymentId, source.paymentId)
          : eq(settlements.noteId, source.noteId),
        isNull(settlements.undoneAt)
      )
    )
    .orderBy(settlements.id)
}

/** Opens the invoices or bills again, because the payment or note is cancelled. */
export async function undoSettlements(
  { tx }: Workspace,
  undone: (typeof settlements.$inferSelect)[]
) {
  for (const settlement of undone) {
    await addSettled(tx, settlement.documentId, -settlement.amount)
    await tx
      .update(settlements)
      .set({ undoneAt: new Date() })
      .where(eq(settlements.id, settlement.id))
  }
}

export function addSettled(tx: Workspace["tx"], documentId: string, amount: Paise) {
  return tx
    .update(documents)
    .set({ settled: sql`${documents.settled} + ${amount}` })
    .where(eq(documents.id, documentId))
}
