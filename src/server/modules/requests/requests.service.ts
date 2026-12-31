import "server-only"
import { refuseDemo } from "../access/demo"
import { and, desc, eq, lt, or, sql, type SQL } from "drizzle-orm"
import { stateName } from "@/shared/india"
import type { CompanyValues, RequestStatus } from "@/shared/onboarding/company.schema"
import { EMPTY_PROFILE } from "@/shared/organisation/profile.schema"
import { getConfig } from "../../config"
import { appDatabase, authDatabase, type Transaction } from "../../db/client"
import { organisationRequests as requests, organisations, users } from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import { contains, countRows, pageAfter, type PageRequest } from "../../graphql/pages"
import { decrypt, encrypt } from "../../security/crypto"
import { limitRate } from "../../security/rate-limit"
import type { Session } from "../../security/sessions"
import { asSystem } from "../access/workspace"
import { recordHistory } from "../history/record"
import { queueEmail } from "../mail/outbox"
import { buildOrganisation } from "../organisation/organisation.service"

/**
 * The platform admin approves new companies. It is whoever signs in with OWNER_EMAIL, which only
 * the server's settings can say, and only after the code of an authenticator app.
 */
export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const { OWNER_EMAIL } = getConfig()
  if (OWNER_EMAIL === "") return false
  const [user] = await authDatabase()
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
  return user?.email === OWNER_EMAIL
}

export async function requirePlatformAdmin(session: Session) {
  if (!(await isPlatformAdmin(session.userId))) throw notAllowed()
  if (!session.mfaAt)
    throw new AppError(
      "MFA_REQUIRED",
      "The admin pages need you to use an authenticator app."
    )
}

// ---------- The person who asks ----------

const profitContext = (userId: string) => `organisation request ${userId} profit`

export async function submitRequest(userId: string, company: CompanyValues) {
  await limitRate("inviteUser", userId)
  const database = authDatabase()
  const [user] = await database
    .select({ name: users.name, email: users.email, demo: users.demo })
    .from(users)
    .where(eq(users.id, userId))
  refuseDemo(user, "ask for an organisation")
  const { name, profit, ...details } = company
  try {
    await database.insert(requests).values({
      userId,
      contactName: user.name,
      email: user.email,
      company: name,
      details,
      profit: profit === null ? null : encrypt(String(profit), profitContext(userId)),
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "You already have a request that is waiting.")
  }
  const { OWNER_EMAIL } = getConfig()
  if (OWNER_EMAIL !== "")
    await queueEmail(database, {
      kind: "request-received",
      to: OWNER_EMAIL,
      company: name,
      from: `${user.name}, ${user.email}`,
    })
}

/** The newest request of this person, or nothing when they never sent one. */
export async function myRequest(userId: string) {
  const [latest] = await authDatabase()
    .select({
      status: requests.status,
      company: requests.company,
      reason: requests.reason,
      createdAt: requests.createdAt,
      decidedAt: requests.decidedAt,
      details: requests.details,
      profit: requests.profit,
    })
    .from(requests)
    .where(eq(requests.userId, userId))
    .orderBy(desc(requests.createdAt))
    .limit(1)
  if (!latest) return null
  return { ...latest, profit: readProfit(latest.profit, userId) }
}

const readProfit = (profit: Buffer | null, userId: string) =>
  profit ? Number(decrypt(profit, profitContext(userId))) : null

/** Somebody with nothing but a waiting request gets no session. */
export async function refuseWhileWaiting(userId: string) {
  const { rows } = await authDatabase().execute<{ waiting: boolean }>(
    sql`select is_waiting_for_approval(${userId}) as waiting`
  )
  if (!rows[0].waiting || (await isPlatformAdmin(userId))) return
  throw new AppError(
    "NOT_ALLOWED",
    "Your registration request is waiting for approval. We email you when it is decided."
  )
}

// ---------- The platform admin ----------

/** Call only after requirePlatformAdmin. */
async function asPlatformAdmin<Result>(
  userId: string,
  work: (tx: Transaction) => Promise<Result>
) {
  return appDatabase().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true),
      set_config('app.org_id', '', true), set_config('app.branch_ids', '', true),
      set_config('app.platform_admin', 'on', true)`)
    return work(tx)
  })
}

export type RequestSort = "createdAt" | "company" | "email"
const SORT = {
  createdAt: { column: requests.createdAt, type: "timestamptz" },
  company: { column: requests.company, type: "text" },
  email: { column: requests.email, type: "text" },
} as const

export async function listRequests(
  session: Session,
  request: PageRequest<RequestSort> & { status?: RequestStatus | null }
) {
  const page = pageAfter(request, SORT, requests.id, {
    field: "createdAt",
    descending: true,
  })
  const filter: SQL | undefined = and(
    request.status ? eq(requests.status, request.status) : undefined,
    request.search
      ? or(
          contains(requests.company, request.search),
          contains(requests.contactName, request.search),
          contains(requests.email, request.search)
        )
      : undefined
  )
  return asPlatformAdmin(session.userId, async (tx) => {
    const total = await countRows(tx, requests, filter)
    const rows = await tx
      .select({
        id: requests.id,
        status: requests.status,
        company: requests.company,
        contactName: requests.contactName,
        email: requests.email,
        details: requests.details,
        createdAt: requests.createdAt,
        sortValue: page.sortValue,
      })
      .from(requests)
      .where(and(filter, page.after))
      .orderBy(page.orderBy)
      .limit(page.size + 1)
    return page.finish(rows, total)
  })
}

export async function getRequest(session: Session, id: string) {
  return asPlatformAdmin(session.userId, async (tx) => {
    const [request] = await tx.select().from(requests).where(eq(requests.id, id))
    if (!request) throw notFound("The request")
    const { rows } = await tx.execute<{ used: boolean }>(
      sql`select is_gstin_in_use(${request.details.gstin}) as used`
    )
    // Whether the details of its organisation are locked. Empty before the setup.
    let locked: boolean | null = null
    if (request.orgId) {
      await tx.execute(sql`select set_config('app.org_id', ${request.orgId}, true)`)
      const [organisation] = await tx
        .select({ stage: organisations.stage, at: organisations.setupLockedAt })
        .from(organisations)
        .where(eq(organisations.id, request.orgId))
      if (organisation && organisation.stage !== "setup")
        locked = organisation.at !== null
    }
    return {
      ...request,
      locked,
      profit: readProfit(request.profit, request.userId),
      earlier: await tx
        .select({
          status: requests.status,
          reason: requests.reason,
          createdAt: requests.createdAt,
          decidedAt: requests.decidedAt,
        })
        .from(requests)
        .where(
          and(
            eq(requests.userId, request.userId),
            lt(requests.createdAt, request.createdAt)
          )
        )
        .orderBy(desc(requests.createdAt))
        .limit(20),
      decidedByName: request.decidedBy ? await nameOf(request.decidedBy) : null,
      // Once approved, the GSTIN is in use by this very company.
      gstinInUse: request.status === "pending" && rows[0].used,
    }
  })
}

async function nameOf(userId: string) {
  const [user] = await authDatabase()
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId))
  return user?.name ?? null
}

/** Waits for anyone else who is deciding the same request, and then sees their answer. */
async function lockWaiting(tx: Transaction, id: string) {
  const [request] = await tx
    .select()
    .from(requests)
    .where(eq(requests.id, id))
    .for("update")
  if (!request) throw notFound("The request")
  if (request.status !== "pending")
    throw new AppError("CONFLICT", "This request was already decided.")
  return request
}

/** Lets a company correct the locked details, or closes them again. */
export async function setOrganisationLock(session: Session, id: string, locked: boolean) {
  const request = await getRequest(session, id)
  if (!request.orgId || request.locked === null)
    throw new AppError("CONFLICT", "There is nothing to unlock yet.")
  if (request.locked === locked) return
  await asSystem(request.orgId, async (workspace) => {
    await workspace.tx
      .update(organisations)
      .set({ setupLockedAt: locked ? new Date() : null })
      .where(eq(organisations.id, request.orgId!))
    await recordHistory(workspace, {
      action: `organisation.${locked ? "locked" : "unlocked"}`,
      entityType: "organisation",
      entityId: request.orgId!,
      label: request.company,
    })
  })
}

/** The organisation, the decision and the email happen together, or not at all. */
export async function approveRequest(session: Session, id: string, remark: string) {
  await asPlatformAdmin(session.userId, async (tx) => {
    const request = await lockWaiting(tx, id)
    const { line1, city, stateCode, pin, gstin } = request.details
    // The organisation belongs to the person who asked, not to the admin.
    await tx.execute(sql`select set_config('app.user_id', ${request.userId}, true)`)
    const slug = await buildOrganisation(
      tx,
      request.userId,
      { ip: null, userAgent: null },
      {
        organisation: {
          name: request.company,
          trade: "",
          profile: {
            ...EMPTY_PROFILE,
            email: request.email,
            address: { ...EMPTY_PROFILE.address, line1, city, stateCode, pin },
          },
        },
        branch: {
          name: "Head office",
          code: "HO",
          stateCode,
          gstin,
          address: `${line1}, ${city}, ${stateName(stateCode)} ${pin}`,
          phone: "",
          contact: request.contactName,
        },
      }
    )
    const [organisation] = await tx
      .update(organisations)
      .set({ stage: "setup" })
      .where(eq(organisations.slug, slug))
      .returning({ id: organisations.id })
    await tx
      .update(requests)
      .set({
        status: "approved",
        reason: remark,
        decidedBy: session.userId,
        decidedAt: new Date(),
        orgId: organisation.id,
      })
      .where(eq(requests.id, id))
    await queueEmail(tx, {
      kind: "request-approved",
      to: request.email,
      company: request.company,
    })
  })
}

export async function rejectRequest(session: Session, id: string, reason: string) {
  await asPlatformAdmin(session.userId, async (tx) => {
    const request = await lockWaiting(tx, id)
    await tx
      .update(requests)
      .set({
        status: "rejected",
        reason,
        decidedBy: session.userId,
        decidedAt: new Date(),
      })
      .where(eq(requests.id, id))
    await queueEmail(tx, {
      kind: "request-rejected",
      to: request.email,
      company: request.company,
      reason,
    })
  })
}
