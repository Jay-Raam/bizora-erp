import { randomBytes, randomInt } from "node:crypto"
import { desc, eq } from "drizzle-orm"
import pg from "pg"
import { inject } from "vitest"
import { authDatabase } from "@/server/db/client"
import { emailOutbox, sessions, users } from "@/server/db/schema"
import { handleGraphql } from "@/server/http/graphql-handler"
import { OUTBOX_CONTEXT, type EmailMessage } from "@/server/modules/mail/outbox"
import { decrypt } from "@/server/security/crypto"
import { currentStep, totpCode } from "@/server/security/totp"
import { createOrganisation as buildFor } from "@/server/modules/organisation/organisation.service"
import { asSuperuser } from "../../scripts/local-postgres"

export const APP = "http://localhost:3000"
export const PASSWORD = "correct horse battery"

type Reply = {
  status: number
  data: Record<string, unknown> | null
  error?: { message: string; code?: string; field?: string }
}

/** Behaves like one person's browser: keeps cookies and sends what a browser would send. */
export class Browser {
  readonly cookies = new Map<string, string>()
  setCookies: string[] = []
  ip = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`

  async send(
    query: string,
    variables: object = {},
    headers: Record<string, string | null> = {}
  ): Promise<Reply> {
    const all = new Headers({
      "content-type": "application/json",
      origin: APP,
      "sec-fetch-site": "same-origin",
      "x-keel-request": "1",
      "x-real-ip": this.ip,
      cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    })
    for (const [name, value] of Object.entries(headers)) {
      if (value === null) all.delete(name)
      else all.set(name, value)
    }
    const response = await handleGraphql(
      new Request(`${APP}/api/graphql`, {
        method: "POST",
        headers: all,
        body: JSON.stringify({ query, variables }),
      })
    )
    this.setCookies = response.headers.getSetCookie()
    for (const cookie of this.setCookies) {
      const [name, value] = cookie.split(";")[0].split("=")
      if (value) this.cookies.set(name, value)
      else this.cookies.delete(name)
    }
    const body = (await response.json()) as {
      data?: Record<string, unknown>
      errors?: { message: string; extensions?: { code?: string; field?: string } }[]
    }
    const [error] = body.errors ?? []
    return {
      status: response.status,
      data: body.data ?? null,
      error: error && { message: error.message, ...error.extensions },
    }
  }

  /** For steps that must work. Returns the single value asked for. */
  async do<Value = unknown>(query: string, variables: object = {}): Promise<Value> {
    const reply = await this.send(query, variables)
    if (reply.error || !reply.data)
      throw new Error(`${query}\n${JSON.stringify(reply.error)}`)
    return Object.values(reply.data)[0] as Value
  }
}

export const newEmail = (name = "person") =>
  `${name}.${randomBytes(4).toString("hex")}@example.com`

export async function lastEmail(to: string): Promise<EmailMessage | undefined> {
  const rows = await authDatabase()
    .select()
    .from(emailOutbox)
    .orderBy(desc(emailOutbox.id))
    .limit(50)
  return rows
    .filter((row) => row.payload)
    .map((row) => JSON.parse(decrypt(row.payload!, OUTBOX_CONTEXT)) as EmailMessage)
    .find((message) => message.to === to)
}

export async function lastCode(to: string): Promise<string> {
  const message = await lastEmail(to)
  if (message?.kind !== "code") throw new Error(`No code was sent to ${to}`)
  return message.code
}

export const otherCode = (code: string) =>
  String((Number(code) + 1) % 1_000_000).padStart(6, "0")

export type Person = { browser: Browser; email: string; id: string }

export async function register(
  name = "Test Person",
  email = newEmail()
): Promise<Person> {
  const browser = new Browser()
  await browser.do(
    `mutation($name: String!, $email: String!, $password: String!) { requestRegistration(name: $name, email: $email, password: $password) }`,
    { name, email, password: PASSWORD }
  )
  await browser.do(`mutation($code: String!) { finishRegistration(code: $code) }`, {
    code: await lastCode(email),
  })
  const [user] = await authDatabase().select().from(users).where(eq(users.email, email))
  return { browser, email, id: user.id }
}

export async function turnOnMfa(
  person: Person
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const { secret } = await person.browser.do<{ secret: string }>(
    `mutation { startMfaSetup { secret } }`
  )
  // A code changes every 30 seconds. One made in the last moments would be too old on arrival.
  const left = 30_000 - (Date.now() % 30_000)
  if (left < 3_000) await new Promise((done) => setTimeout(done, left + 50))
  // The step before now is still accepted, which leaves the current one free for the test.
  const recoveryCodes = await person.browser.do<string[]>(
    `mutation($code: String!) { finishMfaSetup(code: $code) }`,
    {
      code: totpCode(secret, currentStep() - 1),
    }
  )
  return { secret, recoveryCodes }
}

export type Place = { organisation: string; branch?: string }

/** Registers an owner and creates an organisation with a Chennai head office and a Madurai branch. */
export async function createOrganisation(name = "Test Textiles") {
  const owner = await register("Olive Owner")
  // Made directly, because a first organisation otherwise has to be approved. onboarding.test.ts
  // covers that way.
  const slug = await buildFor(
    { id: owner.id, userId: owner.id, mfaAt: Date.now(), provedAt: Date.now() },
    { ip: null, userAgent: null },
    {
      organisation: { name, trade: "Fabric" },
      branch: {
        name: "Chennai",
        code: "CHN",
        stateCode: "33",
        gstin: "",
        address: "",
        phone: "",
        contact: "",
      },
    }
  )
  // Most tests are about roles, so the second step is made optional. mfa.test.ts covers it.
  await superuser((client) =>
    client.query(`update organisations set mfa_policy = 'optional' where slug = $1`, [
      slug,
    ])
  )
  const at: Place = { organisation: slug }
  await owner.browser.do(
    `mutation($at: PlaceInput!, $values: BranchInput!) { addBranch(at: $at, values: $values) }`,
    {
      at,
      values: { name: "Madurai", code: "MDU", stateCode: "33", gstin: "" },
    }
  )
  const organisation = await owner.browser.do<{
    branches: { id: string; slug: string }[]
  }>(`query($at: PlaceInput!) { organisation(at: $at) { branches { id slug } } }`, { at })
  const branchId = (branch: string) =>
    organisation.branches.find((entry) => entry.slug === branch)!.id
  const roles = await owner.browser.do<{ id: string; name: string }[]>(
    `query($at: PlaceInput!) { roles(at: $at) { id name } }`,
    { at }
  )
  const roleId = (role: string) => roles.find((entry) => entry.name === role)!.id
  return { owner, at, slug, branchId, roleId }
}

export type TestOrganisation = Awaited<ReturnType<typeof createOrganisation>>

/** Adds a person through the real invite steps. Leave the branch out for every branch. */
export async function join(
  place: TestOrganisation,
  role: string,
  branch?: string,
  name = `${role} person`
) {
  const person = await register(name)
  await place.owner.browser.do(INVITE, {
    at: place.at,
    email: person.email,
    roleId: place.roleId(role),
    branchId: branch ? place.branchId(branch) : null,
  })
  const [invite] = await person.browser.do<{ id: string }[]>(`query { myInvites { id } }`)
  await person.browser.do(`mutation($id: ID!) { acceptInvite(id: $id) }`, {
    id: invite.id,
  })
  return person
}

export const INVITE = `mutation($at: PlaceInput!, $email: String!, $roleId: ID!, $branchId: ID) {
  invitePerson(at: $at, email: $email, roleId: $roleId, branchId: $branchId)
}`
export const GIVE_ROLE = `mutation($at: PlaceInput!, $userId: ID!, $roleId: ID!, $branchId: ID) {
  giveRole(at: $at, userId: $userId, roleId: $roleId, branchId: $branchId)
}`

/** Makes the session look like it was proved long ago, in the database and the cache. */
export async function forgetProof(person: Person) {
  await authDatabase()
    .update(sessions)
    .set({ provedAt: new Date(0) })
    .where(eq(sessions.userId, person.id))
  const { getRedis } = await import("@/server/security/redis")
  const redis = await getRedis()
  const keys = await redis.keys("session:*")
  if (keys.length > 0) await redis.del(...keys)
}

export const superuser = (work: (client: pg.Client) => Promise<unknown>) =>
  asSuperuser(
    inject("port"),
    process.env.TEST_DATABASE!,
    async (client) => void (await work(client))
  )

/** Connects as one of the app's own database users, to try things the app code never would. */
export async function asDatabaseUser<Result>(
  url: string,
  work: (client: pg.Client) => Promise<Result>
) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return await work(client)
  } finally {
    await client.end()
  }
}

/** Skips the waiting time between tries. */
export async function clearLimits() {
  const { getRedis } = await import("@/server/security/redis")
  const redis = await getRedis()
  const keys = await redis.keys("limit:*")
  if (keys.length > 0) await redis.del(...keys)
}

export type JournalLineValues = {
  accountId: string
  debit: number
  credit: number
  note: string
}

/** Short ways to work with the books in tests. Amounts are in paise. */
export async function openBooks(place: TestOrganisation) {
  const list = await place.owner.browser.do<{ id: string; name: string }[]>(
    `query($at: PlaceInput!, $on: Day!) { accounts(at: $at, on: $on) { id name } }`,
    { at: place.at, on: TODAY }
  )
  const account = (name: string) => list.find((entry) => entry.name === name)!.id
  const lines = (amount: number, credit = amount): JournalLineValues[] => [
    { accountId: account("Rent"), debit: amount, credit: 0, note: "" },
    { accountId: account("Bank"), debit: 0, credit, note: "" },
  ]
  return {
    account,
    lines,
    values: (amount: number, more: object = {}) => ({
      branchId: place.branchId("chennai"),
      date: TODAY,
      memo: "Shop rent",
      lines: lines(amount),
      ...more,
    }),
  }
}

export const TODAY = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
export const SAVE_JOURNAL = `mutation($at: PlaceInput!, $id: ID, $values: JournalInput!) { saveJournal(at: $at, id: $id, values: $values) }`
export const SUBMIT_JOURNAL = `mutation($at: PlaceInput!, $id: ID!) { submitJournal(at: $at, id: $id) }`

/** Writes a journal and sends it. Returns its id and whether it was posted or needs approval. */
export async function sendJournal(person: Person, at: Place, values: object) {
  const id = await person.browser.do<string>(SAVE_JOURNAL, { at, values })
  return { id, status: await person.browser.do<string>(SUBMIT_JOURNAL, { at, id }) }
}
