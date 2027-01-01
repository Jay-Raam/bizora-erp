import { beforeAll, describe, expect, it } from "vitest"
import { createOrganisation, join, type Person, type TestOrganisation } from "./browser"
import { itemValues, SAVE_ITEM } from "./trade"

const RUN = `mutation($at: PlaceInput!, $kind: ImportKind!, $table: [ImportLine!]!, $save: Boolean!, $branchId: ID, $date: Day, $accountId: ID) {
  runImport(at: $at, kind: $kind, table: $table, save: $save, branchId: $branchId, date: $date, accountId: $accountId) {
    rows saved waiting problems { line column message }
  }
}`
const CONTACTS = `query($at: PlaceInput!) { contacts(at: $at, side: sales) { rows { name } } }`
const ITEMS = `query($at: PlaceInput!) { items(at: $at, on: "2026-04-01") { rows { code hsn } } }`
const ACCOUNTS = `query($at: PlaceInput!) { accountChoices(at: $at, purpose: stock) { id name } }`
const ROLE = `mutation($at: PlaceInput!, $values: RoleInput!) { saveRole(at: $at, values: $values) }`

type Report = {
  rows: number
  saved: boolean
  problems: { line: number; column: string; message: string }[]
}

let place: TestOrganisation
let owner: Person
let chennai: { organisation: string; branch: string }

const run = (
  kind: string,
  table: string[][],
  save: boolean,
  extra: object = {},
  person = owner,
  at: object = chennai
) =>
  person.browser.do<Report>(RUN, {
    at,
    kind,
    table: table.map((cells) => ({ cells })),
    save,
    ...extra,
  })

const names = async () =>
  (
    await owner.browser.do<{ rows: { name: string }[] }>(CONTACTS, { at: chennai })
  ).rows.map((row) => row.name)

beforeAll(async () => {
  place = await createOrganisation("Import Mills")
  owner = place.owner
  chennai = { ...place.at, branch: "chennai" }
})

describe("importing", () => {
  const customers = [
    ["Customer name", "GSTIN", "State", "Credit days", "Old number"],
    ["Salem Stores", "", "Tamil Nadu", "15", "7"],
    ["Kochi Traders", "", "32", "", "8"],
  ]

  it("checks without saving, then saves every row", async () => {
    const checked = await run("customers", customers, false)
    expect(checked).toMatchObject({ rows: 2, saved: false, problems: [] })
    expect(await names()).toEqual([])
    const saved = await run("customers", customers, true)
    expect(saved).toMatchObject({ rows: 2, saved: true, problems: [] })
    expect(await names()).toEqual(["Kochi Traders", "Salem Stores"])
  })

  it("saves nothing when one row is wrong, and says which", async () => {
    const report = await run(
      "customers",
      [
        ["Name", "State", "GSTIN"],
        ["Good Row", "Tamil Nadu", ""],
        ["Bad State", "Atlantis", ""],
        ["Twin One", "", "33AAPFU0939F1Z2"],
        ["Twin Two", "", "33AAPFU0939F1Z2"],
      ],
      true
    )
    expect(report.saved).toBe(false)
    expect(report.problems.map(({ line, column }) => [line, column])).toEqual([
      [3, "State"],
      [5, "GSTIN"],
    ])
    expect(await names()).not.toContain("Good Row")
  })

  it("names the headings that are missing", async () => {
    const report = await run("items", [["Name"], ["Saree"]], false)
    expect(report.problems[0].message).toContain("Code, Unit, HSN or SAC, GST %")
  })

  it("brings in items, their opening stock and the opening balances", async () => {
    const items = await run(
      "items",
      [
        ["Code", "Name", "Unit", "HSN", "GST %", "Selling rate"],
        ["SAREE", "Cotton saree", "pcs", "5208", "5%", "1,450.50"],
        ["WHEAT", "Wheat", "KG", "101", "0", ""],
      ],
      true
    )
    expect(items.problems).toEqual([])
    const found = await owner.browser.do<{ rows: { code: string; hsn: string }[] }>(
      ITEMS,
      { at: chennai }
    )
    // The spreadsheet had lost the first 0 of the code.
    expect(found.rows.find((row) => row.code === "WHEAT")?.hsn).toBe("0101")

    const accounts = await owner.browser.do<{ id: string; name: string }[]>(ACCOUNTS, {
      at: chennai,
    })
    const firstDay = {
      branchId: place.branchId("chennai"),
      date: "2026-04-01",
      accountId: accounts.find((account) => account.name.includes("capital"))!.id,
    }
    const wrong = await run(
      "openingStock",
      [
        ["Code", "Qty", "Rate"],
        ["SAREE", "25", "900"],
        ["GHOST", "0", "1"],
      ],
      true,
      firstDay
    )
    expect(wrong.problems.map((problem) => problem.column)).toEqual(["Code", "Quantity"])
    const stock = await run(
      "openingStock",
      [
        ["Code", "Qty", "Rate"],
        ["SAREE", "25", "900"],
      ],
      true,
      firstDay
    )
    expect(stock).toMatchObject({ saved: true, problems: [] })

    await owner.browser.do(SAVE_ITEM, {
      at: chennai,
      values: itemValues("SYRUP", { tracksBatches: true }),
    })
    const syrup = (...rows: string[][]) =>
      run(
        "openingStock",
        [["Code", "Qty", "Rate", "Batch", "Expiry"], ...rows],
        true,
        firstDay
      )
    const unclear = await syrup(
      ["SYRUP", "5", "90", "", ""],
      ["SYRUP", "5", "90", "B1", "31/31/2030"]
    )
    expect(unclear.problems.map((problem) => problem.column)).toEqual([
      "Batch",
      "Expires on",
    ])
    expect(
      await syrup(
        ["SYRUP", "5", "90", "B1", "31/12/2030"],
        ["SYRUP", "7", "90", "B2", ""]
      )
    ).toMatchObject({ saved: true, problems: [] })
    const { rows: shelf } = await owner.browser.do<{ rows: object[] }>(
      `query($at: PlaceInput!) { batches(at: $at) { rows { number expiresOn stock } } }`,
      { at: chennai }
    )
    expect(shelf).toEqual([
      { number: "B1", expiresOn: "2030-12-31", stock: 5_000 },
      { number: "B2", expiresOn: null, stock: 7_000 },
    ])

    const lines = (credit: string) => [
      ["Account", "Debit", "Credit"],
      ["Cash", "5,000", ""],
      ["Owner's capital", "", credit],
    ]
    const short = await run("openingBalances", lines("4000"), true, firstDay)
    expect(short.problems[0].message).toContain("does not balance")
    const balances = await run("openingBalances", lines("5000"), true, firstDay)
    expect(balances).toMatchObject({ saved: true, problems: [] })
  })

  it("is refused without the right to add", async () => {
    const role = await owner.browser.do<string>(ROLE, {
      at: place.at,
      values: {
        name: "Onlooker",
        description: "",
        requiresMfa: false,
        startPage: "",
        permissions: ["customer.view"],
      },
    })
    const onlooker = await join({ ...place, roleId: () => role }, "Onlooker", "chennai")
    const reply = await onlooker.browser.send(RUN, {
      at: chennai,
      kind: "customers",
      table: customers.map((cells) => ({ cells })),
      save: true,
    })
    expect(reply.error?.code).toBe("NOT_ALLOWED")
  })
})
