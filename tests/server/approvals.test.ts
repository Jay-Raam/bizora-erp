import { globSync, readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { attendToApprovals } from "@/server/modules/approvals/time-limits"
import {
  createOrganisation,
  forgetProof,
  join,
  lastEmail,
  openBooks,
  SAVE_JOURNAL,
  sendJournal,
  SUBMIT_JOURNAL,
  superuser,
  TODAY,
  type Person,
  type TestOrganisation,
} from "./browser"

const SAVE_RULE = `mutation($at: PlaceInput!, $id: ID, $kind: String!, $name: String!, $active: Boolean!, $conditions: RuleDocument!, $steps: RuleDocument!) {
  saveApprovalRule(at: $at, id: $id, kind: $kind, name: $name, active: $active, conditions: $conditions, steps: $steps) }`
const WAITING = `query($at: PlaceInput!) { approvalsWaitingForMe(at: $at) { id title } }`
const DECIDE = `mutation($at: PlaceInput!, $id: ID!, $approve: Boolean!, $comment: String!) { decideApproval(at: $at, id: $id, approve: $approve, comment: $comment) }`
const APPROVAL = `query($at: PlaceInput!, $id: ID!) { approval(at: $at, id: $id) { status steps { label state people { name decision decidedBy escalated } } } }`
const JOURNAL = `query($at: PlaceInput!, $id: ID!) { journal(at: $at, id: $id) { status number } }`
const REMOVE = `mutation($at: PlaceInput!, $userId: ID!) { removePerson(at: $at, userId: $userId) }`
const STAND_IN = `mutation($at: PlaceInput!, $standInId: ID!, $startsOn: Day!, $endsOn: Day!) { addStandIn(at: $at, standInId: $standInId, startsOn: $startsOn, endsOn: $endsOn) }`

type Step = {
  approvers: object[]
  needs: "one" | "all"
  timeLimit: object | null
  note?: string
}
const step = (approvers: object[], more: Partial<Step> = {}): Step => ({
  approvers,
  needs: "one",
  timeLimit: null,
  ...more,
})

const addRule = (place: TestOrganisation, steps: Step[], more: object = {}) =>
  place.owner.browser.do<string>(SAVE_RULE, {
    at: place.at,
    kind: "journal",
    name: "All journals",
    active: true,
    conditions: [],
    steps,
    ...more,
  })

const waitingFor = (person: Person, place: TestOrganisation) =>
  person.browser.do<{ id: string; title: string }[]>(WAITING, { at: place.at })
const decide = (
  person: Person,
  place: TestOrganisation,
  id: string,
  approve = true,
  comment = approve ? "Checked" : ""
) => person.browser.send(DECIDE, { at: place.at, id, approve, comment })
const journalOf = (place: TestOrganisation, id: string) =>
  place.owner.browser.do<{ status: string; number: string | null }>(JOURNAL, {
    at: place.at,
    id,
  })

/** An accountant who writes journals, and two branch managers who approve. */
async function createTeam() {
  const place = await createOrganisation()
  const [writer, manager, second] = [
    await join(place, "Accountant", "chennai", "Wasim Writer"),
    await join(place, "Branch manager", "chennai", "Mala Manager"),
    await join(place, "Branch manager", "chennai", "Mohan Manager"),
  ]
  const books = await openBooks(place)
  return {
    place,
    writer,
    manager,
    second,
    books,
    send: (amount = 5_000, more = {}) =>
      sendJournal(writer, place.at, books.values(amount, more)),
  }
}
type Team = Awaited<ReturnType<typeof createTeam>>

describe("asking and deciding", () => {
  let team: Team
  beforeAll(async () => {
    team = await createTeam()
    await addRule(team.place, [step([{ type: "right" }])])
  })

  it("nothing reaches the ledger before the approval, and it does right after", async () => {
    const { id, status } = await team.send()
    expect(status).toBe("approval")
    expect(await journalOf(team.place, id)).toEqual({ status: "approval", number: null })
    expect(await lastEmail(team.manager.email)).toMatchObject({
      kind: "approval-needed",
      requestedBy: "Wasim Writer",
      amount: "₹50.00",
    })

    const [request] = await waitingFor(team.manager, team.place)
    expect((await decide(team.manager, team.place, request.id)).error).toBeUndefined()
    expect((await journalOf(team.place, id)).number).toMatch(/^JV/)
    expect(await lastEmail(team.writer.email)).toMatchObject({
      kind: "approval-result",
      result: "approved",
      by: "Mala Manager",
    })
    expect(await waitingFor(team.second, team.place)).toEqual([])
  })
  it("nobody approves their own request, not even an owner", async () => {
    const own = await sendJournal(team.place.owner, team.place.at, team.books.values(700))
    expect(own.status).toBe("approval")
    expect(await waitingFor(team.place.owner, team.place)).toEqual([])
    const [request] = await waitingFor(team.manager, team.place)
    expect((await decide(team.place.owner, team.place, request.id)).error?.code).toBe(
      "NOT_ALLOWED"
    )
    await decide(team.manager, team.place, request.id)
  })
  it("a person who was not asked cannot decide", async () => {
    await team.send()
    const [request] = await waitingFor(team.manager, team.place)
    const viewer = await join(team.place, "Viewer", "chennai")
    expect((await decide(viewer, team.place, request.id)).error?.code).toBe("NOT_ALLOWED")
    const elsewhere = await join(team.place, "Branch manager", "madurai")
    expect((await decide(elsewhere, team.place, request.id)).error?.code).toBe(
      "NOT_FOUND"
    )
    const outsider = await createOrganisation()
    expect((await decide(outsider.owner, outsider, request.id)).error?.code).toBe(
      "NOT_FOUND"
    )
    await decide(team.manager, team.place, request.id)
  })
  it("a rejection needs a reason and sends the journal back as a draft", async () => {
    const { id } = await team.send()
    const [request] = await waitingFor(team.manager, team.place)
    expect((await decide(team.manager, team.place, request.id, false)).error?.field).toBe(
      "comment"
    )
    await decide(team.manager, team.place, request.id, false, "Wrong month")
    expect((await journalOf(team.place, id)).status).toBe("draft")
    expect((await decide(team.second, team.place, request.id)).error?.code).toBe(
      "CONFLICT"
    )
  })
  it("a journal cannot be changed while it waits, and taking it back cancels the request", async () => {
    const { id } = await team.send()
    const [request] = await waitingFor(team.manager, team.place)
    const change = { at: team.place.at, id, values: team.books.values(9_999_999) }
    expect((await team.writer.browser.send(SAVE_JOURNAL, change)).error?.code).toBe(
      "CONFLICT"
    )
    await team.writer.browser.do(
      `mutation($at: PlaceInput!, $id: ID!) { withdrawJournal(at: $at, id: $id) }`,
      { at: team.place.at, id }
    )
    await team.writer.browser.do(SAVE_JOURNAL, change)
    expect((await decide(team.manager, team.place, request.id)).error?.code).toBe(
      "CONFLICT"
    )
    expect((await journalOf(team.place, id)).status).toBe("draft")
  })
  it("two approvers at the same moment post it once", async () => {
    const { id } = await team.send()
    const [request] = await waitingFor(team.manager, team.place)
    const replies = await Promise.all([
      decide(team.manager, team.place, request.id),
      decide(team.second, team.place, request.id),
    ])
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
    expect((await journalOf(team.place, id)).status).toBe("posted")
  })
  it("the approver hears about closed books, and the request keeps waiting", async () => {
    const day = new Date(Date.parse(TODAY) - 3 * 86_400_000).toISOString().slice(0, 10)
    const { id } = await team.send(5_000, { date: day })
    const [request] = await waitingFor(team.manager, team.place)
    const close = await team.place.owner.browser.send(
      `mutation($at: PlaceInput!, $through: Day!) { closeBooks(at: $at, through: $through) }`,
      { at: team.place.at, through: day }
    )
    expect(close.error?.message).toMatch(/still waits for approval/)
    await decide(team.manager, team.place, request.id)
    expect((await journalOf(team.place, id)).status).toBe("posted")
  })
})

describe("rules", () => {
  it("uses the first that fits, by amount, and posts at once when none does", async () => {
    const { place, books, writer, manager } = await createTeam()
    await addRule(place, [step([{ type: "owner" }])], {
      name: "Large",
      conditions: [{ fact: "amount", is: "above", paise: 5_000_000 }],
    })
    await addRule(
      place,
      [step([{ type: "role", roleId: place.roleId("Branch manager") }])],
      { name: "Middle", conditions: [{ fact: "amount", is: "above", paise: 100_000 }] }
    )
    expect((await sendJournal(writer, place.at, books.values(100_000))).status).toBe(
      "posted"
    )
    await sendJournal(writer, place.at, books.values(100_001, { memo: "Middle one" }))
    await sendJournal(writer, place.at, books.values(5_000_001, { memo: "Large one" }))
    expect((await waitingFor(manager, place)).map((request) => request.title)).toEqual([
      "Middle one",
    ])
    expect(
      (await waitingFor(place.owner, place)).map((request) => request.title)
    ).toEqual(["Large one"])
  })
  it("steps go one after the other, and 'everyone' means everyone", async () => {
    const { place, manager, second, send } = await createTeam()
    await addRule(place, [
      step([{ type: "role", roleId: place.roleId("Branch manager") }], { needs: "all" }),
      step([{ type: "owner" }]),
    ])
    const { id } = await send()
    const [request] = await waitingFor(manager, place)
    expect(await waitingFor(place.owner, place)).toEqual([])
    await decide(manager, place, request.id)
    expect(await waitingFor(place.owner, place)).toEqual([])
    await decide(second, place, request.id)
    expect((await journalOf(place, id)).status).toBe("approval")
    await decide(place.owner, place, request.id)
    expect((await journalOf(place, id)).status).toBe("posted")
  })
  it("changing a rule leaves running requests as they were", async () => {
    const { place, manager, send } = await createTeam()
    const ruleId = await addRule(place, [step([{ type: "right" }])])
    const { id } = await send()
    await addRule(place, [step([{ type: "owner" }]), step([{ type: "right" }])], {
      id: ruleId,
    })
    const [request] = await waitingFor(manager, place)
    await decide(manager, place, request.id)
    expect((await journalOf(place, id)).status).toBe("posted")
  })
  it("a step that fits nobody goes to the owner, and is never skipped", async () => {
    const { place, send } = await createTeam()
    await addRule(place, [step([{ type: "role", roleId: place.roleId("Payroll") }])])
    expect((await send()).status).toBe("approval")
    expect(await waitingFor(place.owner, place)).toHaveLength(1)
  })
  it("refuses to send when only the person themselves could approve", async () => {
    const place = await createOrganisation()
    const books = await openBooks(place)
    await addRule(place, [step([{ type: "right" }])])
    const id = await place.owner.browser.do(SAVE_JOURNAL, {
      at: place.at,
      values: books.values(100),
    })
    const reply = await place.owner.browser.send(SUBMIT_JOURNAL, { at: place.at, id })
    expect(reply.error?.message).toMatch(/nobody except you/)
  })
  it("only people with the right can change rules, after proving who they are", async () => {
    const { place, manager } = await createTeam()
    const rule = {
      at: place.at,
      kind: "journal",
      name: "Mine",
      active: true,
      conditions: [],
      steps: [step([{ type: "right" }])],
    }
    expect((await manager.browser.send(SAVE_RULE, rule)).error?.code).toBe("NOT_ALLOWED")
    await forgetProof(place.owner)
    expect((await place.owner.browser.send(SAVE_RULE, rule)).error?.code).toBe(
      "PROOF_REQUIRED"
    )
  })
  it("refuses broken rules and names from other organisations", async () => {
    const place = await createOrganisation()
    const other = await createOrganisation()
    const save = (more: object) =>
      place.owner.browser.send(SAVE_RULE, {
        at: place.at,
        kind: "journal",
        name: "Rule",
        active: true,
        conditions: [],
        steps: [step([{ type: "right" }])],
        ...more,
      })
    expect((await save({ steps: [] })).error?.code).toBe("INVALID")
    expect((await save({ steps: [step([])] })).error?.code).toBe("INVALID")
    expect((await save({ kind: "anything" })).error?.code).toBe("INVALID")
    const everything = [{ fact: "amount", is: "above", paise: 0 }]
    expect((await save({ conditions: everything })).error?.message).toMatch(
      /Enter the amount/
    )
    expect(
      (
        await save({
          kind: "reopening",
          conditions: [{ fact: "amount", is: "above", paise: 1 }],
        })
      ).error?.code
    ).toBe("INVALID")
    expect(
      (await save({ steps: [step([{ type: "role", roleId: other.roleId("Admin") }])] }))
        .error?.code
    ).toBe("NOT_FOUND")
    expect(
      (await save({ steps: [step([{ type: "person", userId: other.owner.id }])] })).error
        ?.code
    ).toBe("NOT_FOUND")
  })
})

describe("somebody who left", () => {
  it("leaves their request and their journal behind, and others can still decide", async () => {
    const { place, writer, manager, send } = await createTeam()
    await addRule(place, [step([{ type: "right" }])])
    const { id } = await send(8_000)
    await place.owner.browser.do(REMOVE, { at: place.at, userId: writer.id })

    const waiting = await manager.browser.do<{ id: string; requestedBy: string }[]>(
      `query($at: PlaceInput!) { approvalsWaitingForMe(at: $at) { id requestedBy } }`,
      { at: place.at }
    )
    expect(waiting).toMatchObject([{ requestedBy: "Someone who left" }])
    const journals = await place.owner.browser.do<{ total: number; rows: object[] }>(
      `query($at: PlaceInput!) { journals(at: $at) { total rows { id createdBy } } }`,
      { at: place.at }
    )
    expect(journals.rows).toHaveLength(journals.total)
    expect(journals.rows).toContainEqual({ id, createdBy: "Someone who left" })

    expect((await decide(manager, place, waiting[0].id)).error).toBeUndefined()
    expect((await journalOf(place, id)).number).toMatch(/^JV/)
  })
  it("passes their request to an owner when everybody who could decide has left too", async () => {
    const { place, writer, manager, second, send } = await createTeam()
    await addRule(place, [
      step([{ type: "role", roleId: place.roleId("Branch manager") }]),
    ])
    await send(9_000)
    for (const { id } of [writer, manager, second])
      await place.owner.browser.do(REMOVE, { at: place.at, userId: id })
    await attendToApprovals()
    expect(await waitingFor(place.owner, place)).toHaveLength(1)
    expect(await lastEmail(place.owner.email)).toMatchObject({
      kind: "approval-needed",
      reason: "escalated",
      requestedBy: "Someone who left",
    })
  })
  it("never hides records in any list", () => {
    // Only people who are in the team now can be found, so nothing else may depend on them.
    const wrong = globSync("src/server/modules/**/*.ts").flatMap((file) =>
      [
        ...readFileSync(file, "utf8").matchAll(
          /(?<!left )(?:innerJoin\(users|join users).*/g
        ),
      ]
        .map(([line]) => `${file}: ${line}`)
        .filter(
          (line) =>
            !/(memberships|employees)\.userId|m\.user_id|stand_in_id|t\.user_id/.test(
              line
            )
        )
    )
    expect(wrong).toEqual([])
  })
})

describe("standing in", () => {
  it("lets someone decide for a colleague only on the chosen days, and shows it", async () => {
    const { place, writer, manager, second, send } = await createTeam()
    await addRule(place, [step([{ type: "person", userId: manager.id }])])
    await send()
    expect(await waitingFor(second, place)).toEqual([])
    const tomorrow = new Date(Date.parse(TODAY) + 86_400_000).toISOString().slice(0, 10)
    await manager.browser.do(STAND_IN, {
      at: place.at,
      standInId: second.id,
      startsOn: tomorrow,
      endsOn: tomorrow,
    })
    expect(await waitingFor(second, place)).toEqual([])
    await manager.browser.do(STAND_IN, {
      at: place.at,
      standInId: second.id,
      startsOn: TODAY,
      endsOn: tomorrow,
    })
    const [request] = await waitingFor(second, place)
    await decide(second, place, request.id)
    const approval = await writer.browser.do<{ steps: { people: object[] }[] }>(
      APPROVAL,
      { at: place.at, id: request.id }
    )
    expect(approval.steps[0].people).toEqual([
      {
        name: "Mala Manager",
        decision: "approved",
        decidedBy: "Mohan Manager",
        escalated: false,
      },
    ])
  })
  it("does not let the person who asked approve through a stand-in", async () => {
    const { place, writer, manager, send } = await createTeam()
    await addRule(place, [step([{ type: "person", userId: manager.id }])])
    await manager.browser.do(STAND_IN, {
      at: place.at,
      standInId: writer.id,
      startsOn: TODAY,
      endsOn: TODAY,
    })
    await send()
    expect(await waitingFor(writer, place)).toEqual([])
    const [request] = await waitingFor(manager, place)
    expect((await decide(writer, place, request.id)).error?.code).toBe("NOT_ALLOWED")
  })
})

describe("time limits", () => {
  const passTime = (hours: number) =>
    superuser((client) =>
      client.query(
        `update approval_requests set due_at = due_at - $1 * interval '1 hour', remind_at = remind_at - $1 * interval '1 hour' where status = 'waiting'`,
        [hours]
      )
    )
  const limit = (then: object) => ({ timeLimit: { minutes: 8 * 60, then } })

  it("reminds once, then sends it back when the time is over, and never approves", async () => {
    const { place, writer, manager, send } = await createTeam()
    await addRule(place, [
      step([{ type: "person", userId: manager.id }], limit({ action: "expire" })),
    ])
    const { id } = await send()
    await attendToApprovals()
    expect(await lastEmail(manager.email)).toMatchObject({ reason: "asked" })
    await passTime(6.5)
    await attendToApprovals()
    expect(await lastEmail(manager.email)).toMatchObject({ reason: "reminded" })
    expect((await journalOf(place, id)).status).toBe("approval")
    await passTime(2)
    await attendToApprovals()
    expect(await journalOf(place, id)).toEqual({ status: "draft", number: null })
    expect(await lastEmail(writer.email)).toMatchObject({
      kind: "approval-result",
      result: "expired",
    })
    const history = await place.owner.browser.do<{
      rows: { person: string; action: string }[]
    }>(
      `query($at: PlaceInput!) { history(at: $at, first: 1) { rows { person action } } }`,
      { at: place.at }
    )
    expect(history.rows[0]).toEqual({ person: "Automatic", action: "approval.expired" })
  })
  it("passes the request on, and that person can finish the step alone", async () => {
    const { place, manager, second, send } = await createTeam()
    await addRule(place, [
      step(
        [
          { type: "person", userId: manager.id },
          { type: "person", userId: second.id },
        ],
        { needs: "all", ...limit({ action: "escalate", to: { type: "owner" } }) }
      ),
    ])
    const { id } = await send()
    await passTime(9)
    await attendToApprovals()
    const [request] = await waitingFor(place.owner, place)
    expect(await waitingFor(manager, place)).toHaveLength(1)
    await decide(place.owner, place, request.id)
    expect((await journalOf(place, id)).status).toBe("posted")
  })
  it("goes to the owner when everyone who was asked has left", async () => {
    const { place, manager, send } = await createTeam()
    await addRule(place, [step([{ type: "person", userId: manager.id }])])
    await send()
    await place.owner.browser.do(
      `mutation($at: PlaceInput!, $userId: ID!) { removePerson(at: $at, userId: $userId) }`,
      { at: place.at, userId: manager.id }
    )
    await attendToApprovals()
    expect(await waitingFor(place.owner, place)).toHaveLength(1)
  })
})

describe("a level that is closed when its time is over", () => {
  const ROUNDS = `query($at: PlaceInput!, $kind: String!, $id: ID!) { recordApprovals(at: $at, kind: $kind, id: $id) {
    id status locked waitsForMe isMine mayUnlock steps { label state note minutes people { decision comment } } } }`
  const UNLOCK = `mutation($at: PlaceInput!, $id: ID!) { unlockApproval(at: $at, id: $id) }`
  type Round = {
    id: string
    status: string
    locked: boolean
    waitsForMe: boolean
    mayUnlock: boolean
    steps: { state: string; note: string; minutes: number; people: object[] }[]
  }
  const roundsFor = (person: Person, place: TestOrganisation, id: string) =>
    person.browser.do<Round[]>(ROUNDS, { at: place.at, kind: "journal", id })
  const runOut = () =>
    superuser((client) =>
      client.query(
        "update approval_requests set due_at = now() - interval '1 minute', remind_at = null where status = 'waiting'"
      )
    )

  it("cannot be decided until it is unlocked, and then starts again from Level 1", async () => {
    const { place, writer, manager, second, send } = await createTeam()
    const timeLimit = { minutes: 5, then: { action: "lock" } }
    await addRule(place, [
      step([{ type: "person", userId: manager.id }], { note: "Look at the memo" }),
      step([{ type: "person", userId: second.id }], { timeLimit }),
    ])
    const { id } = await send()
    const [first] = await waitingFor(manager, place)
    await decide(manager, place, first.id)
    expect(await waitingFor(second, place)).toHaveLength(1)

    // Closed from the very moment, before the background job has seen it.
    await runOut()
    expect(await waitingFor(second, place)).toEqual([])
    expect((await decide(second, place, first.id)).error?.code).toBe("CONFLICT")
    await attendToApprovals()
    await attendToApprovals()
    expect(await lastEmail(writer.email)).toMatchObject({ result: "locked" })
    expect((await journalOf(place, id)).status).toBe("approval")
    const [locked] = await roundsFor(second, place, id)
    expect(locked).toMatchObject({ locked: true, mayUnlock: true, waitsForMe: false })
    expect(locked.steps.map((entry) => entry.state)).toEqual(["done", "locked"])
    expect(locked.steps[0].note).toBe("Look at the memo")
    expect(locked.steps[1].minutes).toBe(5)

    const [viewer, outsider] = [
      await join(place, "Viewer", "chennai"),
      await createOrganisation(),
    ]
    const unlock = (person: Person, at: object = place.at) =>
      person.browser.send(UNLOCK, { at, id: first.id })
    expect((await unlock(viewer)).error?.code).toBe("NOT_ALLOWED")
    expect((await unlock(outsider.owner, outsider.at)).error?.code).toBe("NOT_FOUND")
    expect((await unlock(writer)).error).toBeUndefined()
    expect((await unlock(writer)).error?.code).toBe("CONFLICT")

    const rounds = await roundsFor(writer, place, id)
    expect(rounds.map((round) => round.status)).toEqual(["waiting", "expired"])
    // What was decided in the first round stays in the history, and does not count again.
    expect(rounds[1].steps[0].people).toEqual([
      { decision: "approved", comment: "Checked" },
    ])
    expect(rounds[0].steps.map((entry) => entry.state)).toEqual(["current", "later"])
    for (const person of [manager, second])
      await decide(person, place, (await waitingFor(person, place))[0].id)
    expect((await journalOf(place, id)).status).toBe("posted")
  })

  it("needs a remark also for approving", async () => {
    const { place, manager, send } = await createTeam()
    await addRule(place, [step([{ type: "right" }])])
    await send()
    const [request] = await waitingFor(manager, place)
    const reply = await decide(manager, place, request.id, true, "  ")
    expect(reply.error).toMatchObject({ code: "INVALID", field: "comment" })
  })
})

describe("the lists of requests", () => {
  it("hold each request in one place for each person", async () => {
    const { place, writer, manager, second, send } = await createTeam()
    await addRule(place, [step([{ type: "person", userId: manager.id }])])
    const count = async (person: Person, view: string | null) =>
      (
        await person.browser.do<{ total: number }>(
          `query($at: PlaceInput!, $view: ApprovalView) { otherApprovals(at: $at, view: $view) { total } }`,
          { at: place.at, view }
        )
      ).total
    const all = async (person: Person) => [
      (await waitingFor(person, place)).length,
      await count(person, "sent"),
      await count(person, "decided"),
      await count(person, "others"),
    ]
    await send()
    expect(await all(writer)).toEqual([0, 1, 0, 0])
    expect(await all(manager)).toEqual([1, 0, 0, 0])
    expect(await all(second)).toEqual([0, 0, 0, 1])
    await decide(manager, place, (await waitingFor(manager, place))[0].id)
    expect(await all(manager)).toEqual([0, 0, 1, 0])
    expect(await count(manager, null)).toBe(1)
  })
})

describe("a flow for each department", () => {
  it("is used for who works there, and shown before anything is sent", async () => {
    const { place, writer, send } = await createTeam()
    let department = ""
    await superuser(async (client) => {
      const org = "(select id from organisations where slug = $1)"
      const { rows } = await client.query(
        `insert into departments (org_id, name) values (${org}, 'Stores') returning id`,
        [place.slug]
      )
      const employee = await client.query(
        `insert into employees (org_id, branch_id, code, name, email, joined_on, user_id)
         values (${org}, $4, 'E1', 'Wasim Writer', $2, '2026-01-01', $3) returning id`,
        [place.slug, writer.email, writer.id, place.branchId("chennai")]
      )
      await client.query(
        `insert into employee_postings (org_id, employee_id, starts_on, branch_id, department_id, job_title)
         values (${org}, $2, '2026-01-01', $3, $4, 'Clerk')`,
        [place.slug, employee.rows[0].id, place.branchId("chennai"), rows[0].id]
      )
      department = rows[0].id
    })
    await addRule(place, [step([{ type: "right" }])], {
      name: "Stores",
      conditions: [{ fact: "department", departmentId: department }],
    })
    const PREVIEW = `query($at: PlaceInput!, $branchId: ID) { approvalPreview(at: $at, kind: "journal", branchId: $branchId, amount: 5000) { label state } }`
    const preview = (person: Person) =>
      person.browser.do(PREVIEW, { at: place.at, branchId: place.branchId("chennai") })
    expect(await preview(writer)).toEqual([
      { label: "Anyone who approves here", state: "later" },
    ])
    expect(await preview(place.owner)).toEqual([])
    expect((await send()).status).toBe("approval")
  })
})

describe("opening closed books", () => {
  it("needs approval by a rule, proof from both people, and gives the days back", async () => {
    const { place, books } = await createTeam()
    const admin = await join(place, "Admin", undefined, "Asha Admin")
    const day = new Date(Date.parse(TODAY) - 4 * 86_400_000).toISOString().slice(0, 10)
    await addRule(place, [step([{ type: "owner" }])], {
      kind: "reopening",
      name: "Owner opens",
    })
    await admin.browser.do(
      `mutation($at: PlaceInput!, $through: Day!) { closeBooks(at: $at, through: $through) }`,
      { at: place.at, through: day }
    )
    const reopen = `mutation($at: PlaceInput!) { reopenBooks(at: $at, reason: "Late bill from the landlord") }`
    expect(await admin.browser.do(reopen, { at: place.at })).toBe(true)
    expect((await admin.browser.send(reopen, { at: place.at })).error?.code).toBe(
      "CONFLICT"
    )
    const draft = await place.owner.browser.do(SAVE_JOURNAL, {
      at: place.at,
      values: books.values(100, { date: day }),
    })
    expect(
      (await place.owner.browser.send(SUBMIT_JOURNAL, { at: place.at, id: draft })).error
        ?.field
    ).toBe("date")

    const [request] = await waitingFor(place.owner, place)
    await forgetProof(place.owner)
    expect((await decide(place.owner, place, request.id)).error?.code).toBe(
      "PROOF_REQUIRED"
    )
    await place.owner.browser.do(
      `mutation { proveIdentity(answer: "correct horse battery") }`
    )
    await decide(place.owner, place, request.id)
    expect(
      await place.owner.browser.do(SUBMIT_JOURNAL, { at: place.at, id: draft })
    ).toBe("posted")
  })
})
