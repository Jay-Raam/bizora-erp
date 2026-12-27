import { beforeAll, describe, expect, it } from "vitest"
import {
  Browser,
  createOrganisation,
  forgetProof,
  GIVE_ROLE,
  INVITE,
  join,
  newEmail,
  register,
  superuser,
  turnOnMfa,
  type Person,
  type TestOrganisation,
} from "./browser"

const TEAM = `query($at: PlaceInput!) { team(at: $at) { total rows { id name roles { id role branch } } } }`
const ROLES = `query($at: PlaceInput!) { roles(at: $at) { id name } }`
const ORGANISATION = `query($at: PlaceInput!) { organisation(at: $at) { name branches { slug } } }`
const SAVE_ROLE = `mutation($at: PlaceInput!, $id: ID, $values: RoleInput!) { saveRole(at: $at, id: $id, values: $values) }`
const REMOVE = `mutation($at: PlaceInput!, $userId: ID!) { removePerson(at: $at, userId: $userId) }`

type Team = {
  total: number
  rows: {
    id: string
    name: string
    roles: { id: string; role: string; branch: string | null }[]
  }[]
}

let first: TestOrganisation
let second: TestOrganisation

beforeAll(async () => {
  ;[first, second] = await Promise.all([
    createOrganisation("First Textiles"),
    createOrganisation("Second Foods"),
  ])
})

describe("between organisations", () => {
  it.each([
    ["see the team", TEAM, {}],
    ["see roles", ROLES, {}],
    ["see its details", ORGANISATION, {}],
    [
      "add a branch",
      `mutation($at: PlaceInput!) { addBranch(at: $at, values: { name: "Mine", code: "MIN", stateCode: "33", gstin: "" }) }`,
      {},
    ],
  ])("an owner of one cannot %s in the other", async (_, query, variables) => {
    const reply = await first.owner.browser.send(query, { at: second.at, ...variables })
    expect(reply).toMatchObject({ data: null, error: { code: "NOT_FOUND" } })
  })
  it("says the same for a place that does not exist", async () => {
    const real = await first.owner.browser.send(TEAM, { at: second.at })
    const made = await first.owner.browser.send(TEAM, {
      at: { organisation: "no-such-place" },
    })
    expect(made).toEqual(real)
  })
  it("cannot use another organisation's branch, role or person by id", async () => {
    const { browser } = first.owner
    const own = { at: first.at, email: newEmail() }
    expect(
      (await browser.send(INVITE, { ...own, roleId: second.roleId("Viewer") })).error
        ?.code
    ).toBe("NOT_FOUND")
    expect(
      (
        await browser.send(INVITE, {
          ...own,
          roleId: first.roleId("Viewer"),
          branchId: second.branchId("madurai"),
        })
      ).error?.code
    ).toBe("NOT_FOUND")
    expect(
      (await browser.send(REMOVE, { at: first.at, userId: second.owner.id })).error?.code
    ).toBe("NOT_FOUND")
  })
  it("one person can hold a different role in each", async () => {
    const person = await join(first, "Admin")
    await second.owner.browser.do(INVITE, {
      at: second.at,
      email: person.email,
      roleId: second.roleId("Viewer"),
    })
    const [invite] = await person.browser.do<{ id: string }[]>(
      `query { myInvites { id } }`
    )
    await person.browser.do(`mutation($id: ID!) { acceptInvite(id: $id) }`, {
      id: invite.id,
    })

    await person.browser.do(TEAM, { at: first.at })
    expect((await person.browser.send(TEAM, { at: second.at })).error?.code).toBe(
      "NOT_ALLOWED"
    )
  })
})

describe("between branches", () => {
  it("shows only the branches a person has a role in", async () => {
    const manager = await join(first, "Branch manager", "madurai")
    const seen = await manager.browser.do<{ branches: { slug: string }[] }>(
      ORGANISATION,
      { at: first.at }
    )
    expect(seen.branches).toEqual([{ slug: "madurai" }])
    const reply = await manager.browser.send(TEAM, {
      at: { ...first.at, branch: "chennai" },
    })
    expect(reply.error?.code).toBe("NOT_FOUND")
  })
  it("a right in one branch does not work in another", async () => {
    const person = await join(first, "Branch manager", "madurai")
    await first.owner.browser.do(GIVE_ROLE, {
      at: first.at,
      userId: person.id,
      roleId: first.roleId("Viewer"),
      branchId: first.branchId("chennai"),
    })
    await person.browser.do(TEAM, { at: { ...first.at, branch: "madurai" } })
    const reply = await person.browser.send(TEAM, {
      at: { ...first.at, branch: "chennai" },
    })
    expect(reply.error?.code).toBe("NOT_ALLOWED")
  })
  it("the view of all branches leaves out people from branches without the right", async () => {
    const place = await createOrganisation()
    const manager = await join(place, "Branch manager", "madurai", "Madurai Manager")
    await join(place, "Sales", "chennai", "Chennai Seller")
    const team = await manager.browser.do<Team>(TEAM, { at: place.at })
    expect(team.rows.map((person) => person.name)).toEqual([
      "Madurai Manager",
      "Olive Owner",
    ])
    expect(team.total).toBe(2)
  })
})

describe("roles", () => {
  it("a viewer cannot change anything", async () => {
    const viewer = await join(first, "Viewer")
    const attempts = [
      viewer.browser.send(INVITE, {
        at: first.at,
        email: newEmail(),
        roleId: first.roleId("Admin"),
      }),
      viewer.browser.send(GIVE_ROLE, {
        at: first.at,
        userId: viewer.id,
        roleId: first.roleId("Admin"),
      }),
      viewer.browser.send(REMOVE, { at: first.at, userId: first.owner.id }),
      viewer.browser.send(SAVE_ROLE, {
        at: first.at,
        values: {
          name: "Mine",
          description: "",
          requiresMfa: false,
          startPage: "",
          permissions: ["role.edit"],
        },
      }),
      viewer.browser.send(`query($at: PlaceInput!) { history(at: $at) { total } }`, {
        at: first.at,
      }),
    ]
    for (const reply of await Promise.all(attempts))
      expect(reply.error?.code).toBe("NOT_ALLOWED")
  })

  describe("someone who may manage only one branch's team", () => {
    let place: TestOrganisation
    let lead: Person
    let leadRole: string
    beforeAll(async () => {
      place = await createOrganisation()
      leadRole = await place.owner.browser.do<string>(SAVE_ROLE, {
        at: place.at,
        values: {
          name: "Team lead",
          description: "",
          requiresMfa: false,
          startPage: "",
          permissions: [
            "team.view",
            "role.view",
            "team.add",
            "team.edit",
            "team.delete",
            "invoice.view",
            "employee.view",
          ],
        },
      })
      lead = await join(place, "Viewer", "madurai")
      await place.owner.browser.do(GIVE_ROLE, {
        at: place.at,
        userId: lead.id,
        roleId: leadRole,
        branchId: place.branchId("madurai"),
      })
    })
    it("can invite there, with rights they have themselves", async () => {
      await lead.browser.do(INVITE, {
        at: place.at,
        email: newEmail(),
        roleId: place.roleId("Viewer"),
        branchId: place.branchId("madurai"),
      })
    })
    it("cannot give rights they do not have", async () => {
      const reply = await lead.browser.send(INVITE, {
        at: place.at,
        email: newEmail(),
        roleId: place.roleId("Admin"),
        branchId: place.branchId("madurai"),
      })
      expect(reply.error?.code).toBe("NOT_ALLOWED")
    })
    it("cannot reach another branch or every branch", async () => {
      const values = { at: place.at, email: newEmail(), roleId: place.roleId("Viewer") }
      expect(
        (
          await lead.browser.send(INVITE, {
            ...values,
            branchId: place.branchId("chennai"),
          })
        ).error?.code
      ).toBe("NOT_FOUND")
      expect((await lead.browser.send(INVITE, values)).error?.code).toBe("NOT_ALLOWED")
    })
    it("cannot remove a person from the organisation", async () => {
      const seller = await join(place, "Viewer", "madurai")
      expect(
        (await lead.browser.send(REMOVE, { at: place.at, userId: seller.id })).error?.code
      ).toBe("NOT_ALLOWED")
    })
    it("cannot create or change roles", async () => {
      const values = {
        name: "Stronger",
        description: "",
        requiresMfa: false,
        startPage: "",
        permissions: ["team.view"],
      }
      expect(
        (await lead.browser.send(SAVE_ROLE, { at: place.at, id: leadRole, values })).error
          ?.code
      ).toBe("NOT_ALLOWED")
    })
  })

  it("nobody can change their own roles, and an admin cannot touch an owner", async () => {
    const admin = await join(first, "Admin")
    const give = { at: first.at, roleId: first.roleId("Sales") }
    expect(
      (await admin.browser.send(GIVE_ROLE, { ...give, userId: admin.id })).error?.code
    ).toBe("NOT_ALLOWED")
    expect(
      (await admin.browser.send(GIVE_ROLE, { ...give, userId: first.owner.id })).error
        ?.code
    ).toBe("NOT_ALLOWED")
    expect(
      (await admin.browser.send(REMOVE, { at: first.at, userId: first.owner.id })).error
        ?.code
    ).toBe("NOT_ALLOWED")
  })
  it("an unknown right is refused", async () => {
    const values = {
      name: "Odd",
      description: "",
      requiresMfa: false,
      startPage: "",
      permissions: ["everything"],
    }
    expect(
      (await first.owner.browser.send(SAVE_ROLE, { at: first.at, values })).error?.code
    ).toBe("INVALID")
  })
  it("taking a role away and removing a person work on the next request", async () => {
    const person = await join(first, "Admin")
    const team = await person.browser.do<Team>(TEAM, { at: first.at })
    const [held] = team.rows.find((row) => row.id === person.id)!.roles
    await first.owner.browser.do(
      `mutation($at: PlaceInput!, $id: ID!) { takeRole(at: $at, id: $id) }`,
      { at: first.at, id: held.id }
    )
    expect((await person.browser.send(TEAM, { at: first.at })).error?.code).toBe(
      "NOT_ALLOWED"
    )
    await first.owner.browser.do(REMOVE, { at: first.at, userId: person.id })
    expect((await person.browser.send(ORGANISATION, { at: first.at })).error?.code).toBe(
      "NOT_FOUND"
    )
  })
})

describe("creating organisations", () => {
  it("gives each its own address when several share a name at the same moment", async () => {
    const people = await Promise.all(
      Array.from({ length: 5 }, () => createOrganisation("Same Name Stores"))
    )
    expect(new Set(people.map((place) => place.slug)).size).toBe(5)
  })
})

describe("invites", () => {
  it("cannot be seen or accepted by someone else", async () => {
    const invited = await register()
    const stranger = await register()
    await first.owner.browser.do(INVITE, {
      at: first.at,
      email: invited.email,
      roleId: first.roleId("Admin"),
    })
    const [invite] = await invited.browser.do<{ id: string }[]>(
      `query { myInvites { id } }`
    )
    expect(await stranger.browser.do(`query { myInvites { id } }`)).toEqual([])
    const accept = `mutation($id: ID!) { acceptInvite(id: $id) }`
    expect((await stranger.browser.send(accept, { id: invite.id })).error?.code).toBe(
      "NOT_FOUND"
    )
    await invited.browser.do(accept, { id: invite.id })
    expect((await invited.browser.send(accept, { id: invite.id })).error?.code).toBe(
      "NOT_FOUND"
    )
  })
  it("cannot be used after they are cancelled or have expired", async () => {
    const accept = `mutation($id: ID!) { acceptInvite(id: $id) }`
    const invited = await register()
    await first.owner.browser.do(INVITE, {
      at: first.at,
      email: invited.email,
      roleId: first.roleId("Viewer"),
    })
    const [invite] = await invited.browser.do<{ id: string }[]>(
      `query { myInvites { id } }`
    )
    await superuser((client) =>
      client.query(
        `update invites set expires_at = now() - interval '1 minute' where id = $1`,
        [invite.id]
      )
    )
    expect((await invited.browser.send(accept, { id: invite.id })).error?.code).toBe(
      "NOT_FOUND"
    )

    await first.owner.browser.do(INVITE, {
      at: first.at,
      email: invited.email,
      roleId: first.roleId("Viewer"),
    })
    const [next] = await invited.browser.do<{ id: string }[]>(
      `query { myInvites { id } }`
    )
    await first.owner.browser.do(
      `mutation($at: PlaceInput!, $id: ID!) { cancelInvite(at: $at, id: $id) }`,
      { at: first.at, id: next.id }
    )
    expect((await invited.browser.send(accept, { id: next.id })).error?.code).toBe(
      "NOT_FOUND"
    )
  })
})

describe("extra checks for sensitive actions", () => {
  it("asks for proof again after a while", async () => {
    const place = await createOrganisation()
    await forgetProof(place.owner)
    const invite = { at: place.at, email: newEmail(), roleId: place.roleId("Viewer") }
    expect((await place.owner.browser.send(INVITE, invite)).error?.code).toBe(
      "PROOF_REQUIRED"
    )
    const prove = `mutation($answer: String!) { proveIdentity(answer: $answer) }`
    expect(
      (await place.owner.browser.send(prove, { answer: "not my password" })).error?.code
    ).toBe("INVALID")
    await place.owner.browser.do(prove, { answer: "correct horse battery" })
    await place.owner.browser.do(INVITE, invite)
  })
  it("keeps people out until they use the app, when the organisation needs it", async () => {
    const place = await createOrganisation()
    await superuser((client) =>
      client.query(`update organisations set mfa_policy = 'sensitive' where slug = $1`, [
        place.slug,
      ])
    )
    const viewer = await addViewer(place)
    expect((await place.owner.browser.send(TEAM, { at: place.at })).error?.code).toBe(
      "MFA_REQUIRED"
    )
    await viewer.browser.do(ORGANISATION, { at: place.at })
    await turnOnMfa(place.owner)
    await place.owner.browser.do(TEAM, { at: place.at })
  })
  it("needs a session for everything except signing in", async () => {
    expect((await new Browser().send(TEAM, { at: first.at })).error?.code).toBe(
      "NOT_SIGNED_IN"
    )
  })
})

/** Adds a viewer directly, for when the owner cannot invite yet. */
async function addViewer(place: TestOrganisation) {
  const viewer = await register("Vera Viewer")
  await superuser(async (client) => {
    await client.query(
      `insert into memberships (org_id, user_id) select id, $1 from organisations where slug = $2`,
      [viewer.id, place.slug]
    )
    await client.query(
      `insert into role_assignments (org_id, user_id, role_id) select id, $1, $2 from organisations where slug = $3`,
      [viewer.id, place.roleId("Viewer"), place.slug]
    )
  })
  return viewer
}
