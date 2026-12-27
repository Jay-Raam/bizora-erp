import "server-only"
import { and, eq, isNull, lt, sql } from "drizzle-orm"
import { authDatabase, type Database, type Transaction } from "../../db/client"
import { recoveryCodes, securityEvents, users } from "../../db/schema"
import type { Client } from "../../security/sessions"

export type User = typeof users.$inferSelect

export type SecurityEvent =
  | "signed-in"
  | "registered"
  | "password-changed"
  | "mfa-on"
  | "mfa-off"
  | "passkey-added"
  | "passkey-removed"
  | "recovery-code-used"
  | "recovery-codes-renewed"
  | "signed-out-everywhere"

type Handle = Database | Transaction

export async function findUserByEmail(email: string): Promise<User | undefined> {
  return (await authDatabase().select().from(users).where(eq(users.email, email)))[0]
}

export async function getUser(id: string): Promise<User> {
  const [user] = await authDatabase().select().from(users).where(eq(users.id, id))
  if (!user) throw new Error("A session points to a user that does not exist")
  return user
}

/** Returns nothing when the email is already taken. */
export async function createUser(values: {
  name: string
  email: string
  passwordHash: string
}) {
  const [user] = await authDatabase()
    .insert(users)
    .values(values)
    .onConflictDoNothing()
    .returning()
  return user as User | undefined
}

export async function updateUser(
  database: Handle,
  id: string,
  values: Partial<Pick<User, "passwordHash" | "mfaSecret" | "mfaEnabledAt">>
) {
  await database.update(users).set(values).where(eq(users.id, id))
}

/** True only for the first use of a step, even when two requests arrive together. */
export async function claimTotpStep(userId: string, step: number): Promise<boolean> {
  const rows = await authDatabase()
    .update(users)
    .set({ mfaLastStep: step })
    .where(and(eq(users.id, userId), lt(users.mfaLastStep, step)))
    .returning({ id: users.id })
  return rows.length === 1
}

export async function claimRecoveryCode(
  userId: string,
  codeHash: Buffer
): Promise<boolean> {
  const rows = await authDatabase()
    .update(recoveryCodes)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(recoveryCodes.userId, userId),
        eq(recoveryCodes.codeHash, codeHash),
        isNull(recoveryCodes.usedAt)
      )
    )
    .returning({ id: recoveryCodes.id })
  return rows.length === 1
}

export async function replaceRecoveryCodes(
  database: Handle,
  userId: string,
  hashes: Buffer[]
) {
  await database.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId))
  if (hashes.length > 0) {
    await database
      .insert(recoveryCodes)
      .values(hashes.map((codeHash) => ({ userId, codeHash })))
  }
}

export async function countRecoveryCodes(userId: string): Promise<number> {
  return authDatabase().$count(
    recoveryCodes,
    and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt))
  )
}

export async function addSecurityEvent(
  database: Handle,
  userId: string,
  kind: SecurityEvent,
  client: Client
) {
  await database.insert(securityEvents).values({
    userId,
    kind,
    ip: client.ip,
    userAgent: client.userAgent?.slice(0, 300),
  })
}

export async function listSecurityEvents(userId: string) {
  return authDatabase()
    .select()
    .from(securityEvents)
    .where(eq(securityEvents.userId, userId))
    .orderBy(sql`${securityEvents.id} desc`)
    .limit(20)
}
