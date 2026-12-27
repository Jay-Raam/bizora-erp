import "server-only"
import { and, desc, eq, notInArray } from "drizzle-orm"
import { authDatabase } from "../../db/client"
import { passwordHistory } from "../../db/schema"

/** How many earlier passwords are remembered and refused, besides the present one. */
const KEPT = 5

export async function oldPasswords(userId: string): Promise<string[]> {
  const rows = await authDatabase()
    .select({ hash: passwordHistory.passwordHash })
    .from(passwordHistory)
    .where(eq(passwordHistory.userId, userId))
    .orderBy(desc(passwordHistory.id))
    .limit(KEPT)
  return rows.map((row) => row.hash)
}

/** Remembers the password that was just replaced, and forgets the ones too old to matter. */
export async function keepOldPassword(userId: string, passwordHash: string) {
  const database = authDatabase()
  await database.insert(passwordHistory).values({ userId, passwordHash })
  const newest = database
    .select({ id: passwordHistory.id })
    .from(passwordHistory)
    .where(eq(passwordHistory.userId, userId))
    .orderBy(desc(passwordHistory.id))
    .limit(KEPT)
  await database
    .delete(passwordHistory)
    .where(
      and(eq(passwordHistory.userId, userId), notInArray(passwordHistory.id, newest))
    )
}
