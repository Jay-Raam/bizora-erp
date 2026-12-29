import { eq } from "drizzle-orm"
import { authDatabase, closeDatabases } from "@/server/db/client"
import { journals, roles, users } from "@/server/db/schema"
import { inWorkspace } from "@/server/modules/access/workspace"
import {
  acceptInvite,
  addBranch,
  createOrganisation,
  listMyInvites,
  updateOrganisation,
} from "@/server/modules/organisation/organisation.service"
import "@/server/modules/approval-subjects"
import { saveApprovalRule } from "@/server/modules/approvals/approval-rules.service"
import { saveJournal, submitJournal } from "@/server/modules/journals/journals.service"
import { listBalances } from "@/server/modules/ledger/balances.service"
import { giveRole, invitePerson } from "@/server/modules/team/team.service"
import { hashPassword } from "@/server/security/password"
import type { Session } from "@/server/security/sessions"
import { addDays, todayInIndia } from "@/shared/dates"
import { gstinCheckCharacter } from "@/shared/india"
import { toPaise } from "@/shared/money"
import { emailOutbox } from "@/server/db/schema"
import { addBank } from "./seed-bank"
import { addPay } from "./seed-pay"
import { addPeople } from "./seed-people"
import { addTrade, findSampleOwner } from "./seed-trade"

/**
 * Sample people and organisations for development. Runs only on an empty database.
 * A demo on the internet gets a password of its own, from `pnpm demo:setup`.
 * They sign in with this password, or with an email code from the terminal.
 *
 *   meena@example.com   owner of both organisations
 *   priya@example.com   a different role in each branch
 *   divya@example.com   sales executive who checks in and asks for leave
 *   karthik@example.com accountant in Chennai, whose larger journals Priya approves
 */
const SAMPLE_PASSWORD = process.env.SAMPLE_PASSWORD || "sample-password-only"

const CLIENT = { ip: null, userAgent: "Sample data" }

async function addPerson(name: string, email: string): Promise<Session> {
  const passwordHash = await hashPassword(SAMPLE_PASSWORD)
  const [user] = await authDatabase()
    .insert(users)
    .values({ name, email, passwordHash })
    .returning()
  return signedIn(user.id)
}

const gstin = (first14: string) => first14 + gstinCheckCharacter(first14)

type SampleRole = { role: string; branch: string }

async function addOrganisation(
  owner: Session,
  person: { session: Session; email: string },
  details: { name: string; trade: string },
  [headOffice, ...others]: {
    name: string
    code: string
    stateCode: string
    gstin: string
    address: string
    phone: string
    contact: string
  }[],
  [firstRole, ...moreRoles]: SampleRole[]
) {
  const organisation = await createOrganisation(owner, CLIENT, {
    organisation: details,
    branch: headOffice,
  })
  const asOwner = <Result>(work: Parameters<typeof inWorkspace<Result>>[4]) =>
    inWorkspace(owner, CLIENT, { organisation }, "organisation.edit", work)

  await asOwner(async (workspace) => {
    await updateOrganisation(workspace, { ...details, mfaPolicy: "optional" })
    for (const branch of others) await addBranch(workspace, branch)
  })
  const find = ({ role, branch }: SampleRole) =>
    asOwner(async ({ tx, access }) => {
      const [found] = await tx.select().from(roles).where(eq(roles.name, role))
      return {
        roleId: found.id,
        branchId: access.branches.find((entry) => entry.name === branch)!.id,
      }
    })

  const first = await find(firstRole)
  await asOwner((workspace) => invitePerson(workspace, { email: person.email, ...first }))
  const [invite] = await listMyInvites(person.session)
  await acceptInvite(person.session, CLIENT, invite.id)
  for (const role of moreRoles) {
    const place = await find(role)
    await asOwner((workspace) =>
      giveRole(workspace, { userId: person.session.userId, ...place })
    )
  }
}

async function main() {
  if (process.env.NODE_ENV === "production")
    throw new Error("Sample data is for development only")
  if ((await authDatabase().$count(users)) === 0) await addPeopleAndPlaces()
  await addBooks()
  const ownerId = await findSampleOwner()
  if (ownerId) {
    const owner = signedIn(ownerId)
    await addTrade(owner)
    await addPeople(
      owner,
      await addMember(owner, "Divya Krishnan", "divya@example.com", "Employee")
    )
    // The app works without these parts, so a problem here must not stop it.
    await addPay(owner).catch((error) =>
      console.warn("The sample payroll was not added:", (error as Error).message)
    )
    await addBank(owner).catch((error) =>
      console.warn("The sample bank statement was not added:", (error as Error).message)
    )
  }
  await authDatabase().delete(emailOutbox)
}

async function addPeopleAndPlaces() {
  const owner = await addPerson("Meena Raman", "meena@example.com")
  const priya = {
    session: await addPerson("Priya Raman", "priya@example.com"),
    email: "priya@example.com",
  }
  await addOrganisation(
    owner,
    priya,
    { name: "Meenakshi Textiles", trade: "Fabric and garments" },
    [
      {
        name: "Chennai",
        code: "CHN",
        stateCode: "33",
        gstin: gstin("33AAAAA0000A1Z"),
        address: "14 Mint Street, Sowcarpet, Chennai 600079",
        phone: "",
        contact: "",
      },
      {
        name: "Madurai",
        code: "MDU",
        stateCode: "33",
        gstin: gstin("33AAAAA0000A1Z"),
        address: "82 South Masi Street, Madurai 625001",
        phone: "",
        contact: "",
      },
      {
        name: "Bengaluru",
        code: "BLR",
        stateCode: "29",
        gstin: gstin("29AAAAA0000A1Z"),
        address: "27 Chickpet Main Road, Bengaluru 560053",
        phone: "",
        contact: "",
      },
    ],
    [
      { role: "Branch manager", branch: "Chennai" },
      { role: "Viewer", branch: "Madurai" },
      { role: "Accountant", branch: "Bengaluru" },
    ]
  )
  await addOrganisation(
    owner,
    priya,
    { name: "Vaigai Foods", trade: "Packaged foods" },
    [
      {
        name: "Coimbatore",
        code: "CBE",
        stateCode: "33",
        gstin: gstin("33BBBBB0000B1Z"),
        address: "5 Oppanakara Street, Coimbatore 641001",
        phone: "",
        contact: "",
      },
    ],
    [{ role: "Accountant", branch: "Coimbatore" }]
  )
  console.log("Added sample organisations. The sign-in details are in scripts/seed.ts.")
}

const BOOKS = "meenakshi-textiles"

/** Adds approval rules and a few journals, unless someone has already worked in the sample books. */
async function addBooks() {
  const [owner] = await authDatabase()
    .select()
    .from(users)
    .where(eq(users.email, "meena@example.com"))
  if (!owner) return
  const asOwner = signedIn(owner.id)
  const isFresh = await inWorkspace(
    asOwner,
    CLIENT,
    { organisation: BOOKS },
    "member",
    async ({ tx, access }) => {
      const count = await tx.$count(journals, eq(journals.orgId, access.organisation.id))
      return count === 0 && access.organisation.createdBy === owner.id
    }
  ).catch(() => false)
  if (!isFresh) return

  const writer = await addMember(
    asOwner,
    "Karthik S",
    "karthik@example.com",
    "Accountant"
  )
  const work = <Result>(
    session: Session,
    job: Parameters<typeof inWorkspace<Result>>[4]
  ) => inWorkspace(session, CLIENT, { organisation: BOOKS }, "journal.add", job)
  const known = await work(asOwner, async (workspace) => {
    const list = await listBalances(workspace, todayInIndia())
    return {
      accounts: list,
      branch: workspace.access.branches.find((branch) => branch.slug === "chennai")!,
    }
  })
  const account = (name: string) =>
    known.accounts.find((entry) => entry.name === name)!.id

  async function write(
    session: Session,
    memo: string,
    daysAgo: number,
    debit: string,
    credit: string,
    rupees: number
  ) {
    const amount = toPaise(rupees)
    const line = (accountId: string, side: "debit" | "credit") => ({
      accountId,
      note: "",
      debit: 0,
      credit: 0,
      [side]: amount,
    })
    await work(session, async (workspace) => {
      const id = await saveJournal(workspace, null, {
        branchId: known.branch.id,
        date: addDays(todayInIndia(), -daysAgo),
        memo,
        lines: [line(account(debit), "debit"), line(account(credit), "credit")],
      })
      await submitJournal(workspace, id)
    })
  }
  await write(
    asOwner,
    "Money put in by the owner",
    40,
    "Bank",
    "Owner's capital",
    1_500_000
  )
  await write(
    asOwner,
    "Sewing tables and shelves",
    35,
    "Furniture and equipment",
    "Bank",
    184_000
  )
  await write(asOwner, "Shop rent for last month", 20, "Rent", "Bank", 85_000)
  await write(asOwner, "Electricity bill", 12, "Electricity and internet", "Bank", 14_260)

  await inWorkspace(
    asOwner,
    CLIENT,
    { organisation: BOOKS },
    "approvalRule.add",
    async (workspace) => {
      await saveApprovalRule(workspace, null, {
        kind: "journal",
        name: "Journals above ₹50,000",
        active: true,
        conditions: [{ fact: "amount", is: "above", paise: toPaise(50_000) }],
        steps: [
          {
            approvers: [{ type: "right" }],
            needs: "one",
            timeLimit: {
              minutes: 24 * 60,
              then: { action: "escalate", to: { type: "owner" } },
            },
          },
        ],
      })
      await saveApprovalRule(workspace, null, {
        kind: "reopening",
        name: "An owner opens closed books",
        active: true,
        conditions: [],
        steps: [{ approvers: [{ type: "owner" }], needs: "one", timeLimit: null }],
      })
    }
  )
  await write(writer, "Repairs after the water leak", 2, "Other expenses", "Bank", 72_500)
  await write(writer, "Courier charges", 1, "Transport", "Bank", 1_840)
  console.log("Added sample journals and approval rules.")
}

const signedIn = (userId: string): Session => ({
  id: userId,
  userId,
  mfaAt: Date.now(),
  provedAt: Date.now(),
})

/** Adds someone with one role in the Chennai branch of the sample books. */
async function addMember(
  owner: Session,
  name: string,
  email: string,
  roleName: string
): Promise<Session> {
  const [known] = await authDatabase().select().from(users).where(eq(users.email, email))
  if (known) return signedIn(known.id)
  const member = await addPerson(name, email)
  await inWorkspace(
    owner,
    CLIENT,
    { organisation: BOOKS },
    "team.add",
    async (workspace) => {
      const [role] = await workspace.tx
        .select()
        .from(roles)
        .where(eq(roles.name, roleName))
      const branchId = workspace.access.branches.find(
        (branch) => branch.slug === "chennai"
      )!.id
      await invitePerson(workspace, { email, roleId: role.id, branchId })
    }
  )
  const [invite] = await listMyInvites(member)
  await acceptInvite(member, CLIENT, invite.id)
  return member
}

main()
  .then(closeDatabases)
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
