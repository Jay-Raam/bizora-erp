import { readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import {
  createOrganisation,
  join,
  superuser,
  type Person,
  type TestOrganisation,
} from "./browser"
import { contactValues, itemValues, lineOf, SAVE, SAVE_CONTACT, SAVE_ITEM } from "./trade"

const CONTACTS = `query($at: PlaceInput!) { contacts(at: $at, side: sales) { rows { id name } } }`
const CONTACT = `query($at: PlaceInput!, $id: ID!) { contact(at: $at, id: $id) { name } }`
const ITEMS = `query($at: PlaceInput!) { items(at: $at, on: "2026-04-01") { rows { id code } } }`
const ROLE = `mutation($at: PlaceInput!, $values: RoleInput!) { saveRole(at: $at, values: $values) }`
const ACCOUNT = `mutation($at: PlaceInput!) { addAccount(at: $at, code: "9100", name: "Chennai petty cash", type: asset, description: "", cashFlow: operating, holdsMoney: true) }`
const ACCOUNTS = `query($at: PlaceInput!) { accountChoices(at: $at, purpose: money) { id name } }`
const JOURNAL = `mutation($at: PlaceInput!, $values: JournalInput!) { saveJournal(at: $at, values: $values) }`
const POST = `mutation($at: PlaceInput!, $id: ID!) { submitJournal(at: $at, id: $id) }`
const TRANSFER = `mutation($at: PlaceInput!, $values: TransferInput!) { sendTransfer(at: $at, values: $values) }`
const BUY = `mutation($at: PlaceInput!, $id: ID!) { submitDocument(at: $at, id: $id) }`

let place: TestOrganisation
let owner: Person
let local: Person
let chennai: { organisation: string; branch: string }
let madurai: { organisation: string; branch: string }

const run = <Value>(person: Person, at: object, query: string, variables = {}) =>
  person.browser.do<Value>(query, { at, ...variables })
const send = (person: Person, at: object, query: string, variables = {}) =>
  person.browser.send(query, { at, ...variables })
const namesAt = async (at: object, person = owner) =>
  (await run<{ rows: { name: string }[] }>(person, at, CONTACTS)).rows.map(
    (row) => row.name
  )
const codesAt = async (at: object) =>
  (await run<{ rows: { code: string }[] }>(owner, at, ITEMS)).rows.map((row) => row.code)

beforeAll(async () => {
  place = await createOrganisation("Branch Mills")
  owner = place.owner
  chennai = { ...place.at, branch: "chennai" }
  madurai = { ...place.at, branch: "madurai" }
  const role = await run<string>(owner, place.at, ROLE, {
    values: {
      name: "Branch buyer",
      description: "",
      requiresMfa: false,
      startPage: "",
      permissions: [
        "customer.view",
        "customer.add",
        "item.view",
        "item.add",
        "invoice.view",
        "invoice.add",
      ],
    },
  })
  local = await join({ ...place, roleId: () => role }, "Branch buyer", "madurai")
})

describe("customers, vendors and items of a branch", () => {
  it("are seen only where they were added, or everywhere from the view of all", async () => {
    const own = await run<string>(owner, chennai, SAVE_CONTACT, {
      values: contactValues("Chennai Silks"),
    })
    await run(owner, place.at, SAVE_CONTACT, { values: contactValues("Everybody Ltd") })
    expect(await namesAt(chennai)).toEqual(["Chennai Silks", "Everybody Ltd"])
    expect(await namesAt(madurai)).toEqual(["Everybody Ltd"])
    expect(await namesAt(place.at)).toContain("Chennai Silks")
    expect(await namesAt(place.at, local)).toEqual(["Everybody Ltd"])
    const peek = await send(local, madurai, CONTACT, { id: own })
    expect(peek.error?.code).toBe("NOT_FOUND")
  })

  it("can repeat a GSTIN or code in another branch, but not in one", async () => {
    const gstin = { gstin: "33AAPFU0939F1Z2" }
    await run(owner, chennai, SAVE_CONTACT, {
      values: contactValues("Twin Traders", gstin),
    })
    await run(owner, madurai, SAVE_CONTACT, {
      values: contactValues("Twin Traders", gstin),
    })
    const again = await send(owner, madurai, SAVE_CONTACT, {
      values: contactValues("Twin again", gstin),
    })
    expect(again.error?.field).toBe("gstin")

    await run(owner, chennai, SAVE_ITEM, { values: itemValues("SAREE") })
    await run(local, madurai, SAVE_ITEM, { values: itemValues("SAREE") })
    const twice = await send(owner, madurai, SAVE_ITEM, { values: itemValues("SAREE") })
    expect(twice.error?.field).toBe("code")
    expect(await codesAt(chennai)).toEqual(["SAREE"])
  })

  it("cannot be used on a paper of another branch", async () => {
    const own = await run<string>(owner, chennai, SAVE_CONTACT, {
      values: contactValues("Only Chennai"),
    })
    const item = await run<string>(owner, madurai, SAVE_ITEM, {
      values: itemValues("LOCAL"),
    })
    const reply = await send(owner, place.at, SAVE, {
      kind: "invoice",
      values: {
        branchId: place.branchId("madurai"),
        contactId: own,
        date: "2026-04-01",
        dueDate: "2026-04-01",
        placeOfSupply: "33",
        reference: "",
        reverseCharge: false,
        notes: "",
        lines: [lineOf(item, 1, 100)],
      },
    })
    expect(reply.error?.code).toBe("NOT_FOUND")
  })

  it("go along when goods are moved to another branch", async () => {
    const item = await run<string>(owner, chennai, SAVE_ITEM, {
      values: itemValues("MOVE"),
    })
    const vendor = await run<string>(owner, chennai, SAVE_CONTACT, {
      values: contactValues("Mill", { isCustomer: false, isVendor: true }),
    })
    const bill = await run<string>(owner, chennai, SAVE, {
      kind: "bill",
      values: {
        branchId: place.branchId("chennai"),
        contactId: vendor,
        date: "2026-04-01",
        dueDate: "2026-04-01",
        placeOfSupply: "33",
        reference: "M-1",
        reverseCharge: false,
        notes: "",
        lines: [lineOf(item, 5, 100)],
      },
    })
    await run(owner, chennai, BUY, { id: bill })
    expect(await codesAt(madurai)).not.toContain("MOVE")
    await run(owner, chennai, TRANSFER, {
      values: {
        fromBranchId: place.branchId("chennai"),
        toBranchId: place.branchId("madurai"),
        date: "2026-04-02",
        notes: "",
        lines: [{ itemId: item, quantity: 2000 }],
      },
    })
    expect(await codesAt(madurai)).toContain("MOVE")
  })
})

describe("accounts of a branch", () => {
  it("are not used by another branch", async () => {
    await run(owner, chennai, ACCOUNT)
    const names = async (at: object) =>
      (await run<{ name: string; id: string }[]>(owner, at, ACCOUNTS)).map(
        (account) => account.name
      )
    expect(await names(chennai)).toContain("Chennai petty cash")
    expect(await names(madurai)).not.toContain("Chennai petty cash")
    const all = await run<{ name: string; id: string }[]>(owner, place.at, ACCOUNTS)
    const id = (name: string) => all.find((account) => account.name === name)!.id
    const journal = await run<string>(owner, place.at, JOURNAL, {
      values: {
        branchId: place.branchId("madurai"),
        date: "2026-04-01",
        memo: "Cash taken out",
        lines: [
          { accountId: id("Chennai petty cash"), debit: 100, credit: 0, note: "" },
          { accountId: id("Bank"), debit: 0, credit: 100, note: "" },
        ],
      },
    })
    const posted = await send(owner, place.at, POST, { id: journal })
    expect(posted.error?.message).toContain("belongs to another branch")
  })
})

describe("the change for what was there before", () => {
  it("keeps a record where it was used, and otherwise in the head office", async () => {
    const used = await run<string>(owner, place.at, SAVE_CONTACT, {
      values: contactValues("Old Customer"),
    })
    await run<string>(owner, place.at, SAVE_CONTACT, {
      values: contactValues("Never Used"),
    })
    const item = await run<string>(owner, place.at, SAVE_ITEM, {
      values: itemValues("OLD"),
    })
    await run(owner, place.at, SAVE, {
      kind: "invoice",
      values: {
        branchId: place.branchId("madurai"),
        contactId: used,
        date: "2026-04-01",
        dueDate: "2026-04-01",
        placeOfSupply: "33",
        reference: "",
        reverseCharge: false,
        notes: "",
        lines: [lineOf(item, 1, 100)],
      },
    })
    const sql = readFileSync("drizzle/0035_branch_lists_security.sql", "utf8")
    const moves = sql.slice(sql.indexOf("update contacts c set"))
    await superuser(async (client) => {
      for (const statement of moves.split("--> statement-breakpoint"))
        await client.query(statement)
    })
    expect(await namesAt(madurai)).toContain("Old Customer")
    expect(await namesAt(madurai)).not.toContain("Never Used")
    expect(await namesAt(chennai)).toContain("Never Used")
    expect(await codesAt(madurai)).toContain("OLD")
  })
})
