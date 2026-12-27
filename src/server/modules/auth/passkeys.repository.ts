import "server-only"
import { and, eq, sql } from "drizzle-orm"
import { authDatabase } from "../../db/client"
import { passkeys } from "../../db/schema"

export const listPasskeys = (userId: string) =>
  authDatabase()
    .select({
      id: passkeys.id,
      credentialId: passkeys.credentialId,
      transports: passkeys.transports,
      name: passkeys.name,
      createdAt: passkeys.createdAt,
      lastUsedAt: passkeys.lastUsedAt,
    })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(passkeys.id)

export async function findPasskey(credentialId: string) {
  const [found] = await authDatabase()
    .select()
    .from(passkeys)
    .where(eq(passkeys.credentialId, credentialId))
  return found
}

export async function notePasskeyUse(id: string, counter: number) {
  await authDatabase()
    .update(passkeys)
    .set({ counter, lastUsedAt: sql`now()` })
    .where(eq(passkeys.id, id))
}

export async function deletePasskey(userId: string, id: string): Promise<boolean> {
  const removed = await authDatabase()
    .delete(passkeys)
    .where(and(eq(passkeys.userId, userId), eq(passkeys.id, id)))
    .returning({ id: passkeys.id })
  return removed.length > 0
}

export async function removeAllPasskeys(userId: string) {
  await authDatabase().delete(passkeys).where(eq(passkeys.userId, userId))
}
