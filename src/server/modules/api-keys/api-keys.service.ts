import "server-only"
import { and, eq, isNull, sql } from "drizzle-orm"
import { apiKeys, users } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { randomToken, sha256 } from "../../security/crypto"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"

export const KEY_PREFIX = "bz_"
const MOST_KEYS = 20

export async function listApiKeys({ tx, access }: Workspace) {
  return tx
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      starts: apiKeys.starts,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
      madeBy: users.name,
    })
    .from(apiKeys)
    .leftJoin(users, eq(users.id, apiKeys.createdBy))
    .where(and(eq(apiKeys.orgId, access.organisation.id), isNull(apiKeys.revokedAt)))
    .orderBy(apiKeys.id)
}

/** Returns the key. It is shown once and cannot be read again. */
export async function createApiKey(workspace: Workspace, name: string): Promise<string> {
  const { tx, access } = workspace
  if ((await listApiKeys(workspace)).length >= MOST_KEYS)
    throw new AppError("CONFLICT", "Switch a key off first. Twenty is the most.")
  const key = `${KEY_PREFIX}${randomToken()}`
  const [row] = await tx
    .insert(apiKeys)
    .values({
      orgId: access.organisation.id,
      name,
      tokenHash: sha256(key),
      starts: key.slice(0, 10),
      createdBy: access.user.id,
    })
    .returning({ id: apiKeys.id })
  await record(workspace, row.id, "created", name)
  return key
}

export async function revokeApiKey(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [row] = await tx
    .update(apiKeys)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(apiKeys.orgId, access.organisation.id),
        eq(apiKeys.id, id),
        isNull(apiKeys.revokedAt)
      )
    )
    .returning({ name: apiKeys.name })
  if (!row) throw notFound("The key")
  await record(workspace, id, "revoked", row.name)
}

const record = (workspace: Workspace, id: string, what: string, name: string) =>
  recordHistory(workspace, {
    action: `apiKey.${what}`,
    entityType: "apiKey",
    entityId: id,
    label: name,
    changes: [],
  })
