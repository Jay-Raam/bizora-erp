import { beforeAll, describe, expect, it } from "vitest"
import {
  EMPTY_PROFILE,
  profileFormSchema,
  toProfileForm,
  type OrganisationProfile,
} from "@/shared/organisation/profile.schema"
import { createOrganisation, join, type Person } from "./browser"
import { lineOf, openShop, SAVE, type Shop } from "./trade"

const PROFILE = `query($at: PlaceInput!) { organisationProfile(at: $at) { profile divisionTypes active canSwitch } }`
const UPDATE = `mutation($at: PlaceInput!, $profile: ProfileDocument) {
  updateOrganisation(at: $at, values: { name: "Test Textiles", trade: "Fabric" }, mfaPolicy: optional, profile: $profile) }`
const DIVISIONS = `mutation($at: PlaceInput!, $names: [String!]!) { saveDivisionTypes(at: $at, names: $names) }`
const SET_ACTIVE = `mutation($at: PlaceInput!, $active: Boolean!) { setOrganisationActive(at: $at, active: $active) }`
const PLACES = `query($at: PlaceInput!, $kind: PlaceKind, $onlyOpen: Boolean) { places(at: $at, kind: $kind, onlyOpen: $onlyOpen) { id name branch closed } }`
const SAVE_PLACE = `mutation($at: PlaceInput!, $id: ID, $values: ProfileDocument!) { savePlace(at: $at, id: $id, values: $values) }`
const CLOSE_PLACE = `mutation($at: PlaceInput!, $id: ID!, $closed: Boolean!) { setPlaceClosed(at: $at, id: $id, closed: $closed) }`
const HISTORY = `query($at: PlaceInput!, $type: String) { history(at: $at, entityType: $type) { rows { action changes { field before after } } } }`

const profile: OrganisationProfile = {
  ...EMPTY_PROFILE,
  legalName: "Test Textiles Private Limited",
  type: "Private limited company",
  pan: "ABCDE1234F",
  address: { ...EMPTY_PROFILE.address, line1: "4 Mill Road", city: "Salem" },
  contacts: [{ name: "Ravi", designation: "Manager", mobile: "9000000001", email: "" }],
  directors: [{ name: "Olive", position: "Director", share: 6000 }],
}
const unit = (more: object = {}) => ({
  kind: "unit",
  name: "Weaving hall",
  branchId,
  division: "",
  phone: "",
  email: "",
  address: { ...EMPTY_PROFILE.address, line1: "7 Loom Street", stateCode: "33" },
  ...more,
})

let shop: Shop
let branchId = ""
let owner: Person
const refusal = async (person: Person, query: string, variables: object) =>
  (await person.browser.send(query, { at: shop.at, ...variables })).error

beforeAll(async () => {
  shop = await openShop()
  owner = shop.place.owner
  branchId = shop.place.branchId("chennai")
})

describe("the details of an organisation", () => {
  it("keeps what was typed and writes it into the history", async () => {
    await owner.browser.do(UPDATE, { at: shop.at, profile })
    const saved = await owner.browser.do<{ profile: OrganisationProfile }>(PROFILE, {
      at: shop.at,
    })
    expect(saved.profile).toEqual(profile)
    const { rows: items } = await owner.browser.do<{
      rows: { action: string; changes: { field: string; after: string }[] }[]
    }>(HISTORY, { at: shop.at, type: "organisation" })
    const changes = items.find((item) => item.action === "organisation.changed")!.changes
    expect(changes).toContainEqual(
      expect.objectContaining({ field: "Directors", after: "Olive, Director, 60%" })
    )
    // The country alone is no address, so an empty one must not show up as a change.
    expect(changes.find((change) => change.field === "Address")!.after).toContain(
      "4 Mill Road"
    )
  })

  it.each([
    ["a wrong PAN", { pan: "123" }],
    ["shares above 100%", { directors: [profile.directors[0], profile.directors[0]] }],
    ["an address that runs code", { website: "javascript:alert(1)" }],
  ])("refuses %s", async (_, change) => {
    const error = await refusal(owner, UPDATE, { profile: { ...profile, ...change } })
    expect(error?.code).toBe("INVALID")
  })

  it("shows tax numbers only to people with that right", async () => {
    const seller = await join(shop.place, "Sales", "chennai")
    expect((await refusal(seller, PROFILE, {}))?.code).toBe("NOT_ALLOWED")
    expect((await refusal(seller, UPDATE, { profile }))?.code).toBe("NOT_ALLOWED")
  })

  it("can be typed again from what was saved", () => {
    expect(profileFormSchema.parse(toProfileForm(profile))).toEqual(profile)
  })

  it("lets only an owner switch it off, and keeps everybody else out then", async () => {
    const place = await createOrganisation("Sleeping Mills")
    const admin = await join(place, "Admin")
    const off = { at: place.at, active: false }
    expect((await admin.browser.send(SET_ACTIVE, off)).error?.code).toBe("NOT_ALLOWED")
    await place.owner.browser.do(SET_ACTIVE, off)
    const inside = await admin.browser.send(PLACES, { at: place.at })
    expect(inside.error?.message).toContain("switched off")
    await place.owner.browser.do(SET_ACTIVE, { at: place.at, active: true })
    expect((await admin.browser.send(PLACES, { at: place.at })).error).toBeUndefined()
  })
})

describe("units, locations and division types", () => {
  it("needs a branch for a unit and a known division type", async () => {
    expect(
      (await refusal(owner, SAVE_PLACE, { values: unit({ branchId: "" }) }))?.field
    ).toBe("branchId")
    const values = unit({ division: "Production" })
    expect((await refusal(owner, SAVE_PLACE, { values }))?.field).toBe("division")
    await owner.browser.do(DIVISIONS, { at: shop.at, names: ["Production", "Office"] })
    await owner.browser.do(SAVE_PLACE, { at: shop.at, values })
    expect((await refusal(owner, SAVE_PLACE, { values }))?.code).toBe("CONFLICT")
    const double = await refusal(owner, DIVISIONS, { names: ["Office", "office"] })
    expect(double?.code).toBe("INVALID")
  })

  it("keeps a location without a branch, and never shows one of another organisation", async () => {
    const values = unit({ kind: "location", name: "Client site", branchId: "" })
    const id = await owner.browser.do<string>(SAVE_PLACE, { at: shop.at, values })
    const other = await createOrganisation("Other Mills")
    const look = await other.owner.browser.do<object[]>(PLACES, { at: other.at })
    expect(look).toEqual([])
    const steal = await other.owner.browser.send(CLOSE_PLACE, {
      at: other.at,
      id,
      closed: true,
    })
    expect(steal.error?.code).toBe("NOT_FOUND")
  })

  it("prints the unit on an order, but not a closed one", async () => {
    const id = await owner.browser.do<string>(SAVE_PLACE, {
      at: shop.at,
      values: unit({ name: "Dye house" }),
    })
    const values = {
      ...shop.values(shop.known.vendor, [lineOf(shop.known.saree, 1, 100_000)]),
      shipToId: id,
    }
    const order = await owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "purchaseOrder",
      values,
    })
    const { shipTo } = await owner.browser.do<{ shipTo: string }>(
      `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { shipTo } }`,
      { at: shop.at, id: order }
    )
    expect(shipTo).toBe("Dye house\n7 Loom Street\nTamil Nadu")
    await owner.browser.do(CLOSE_PLACE, { at: shop.at, id, closed: true })
    const again = await refusal(owner, SAVE, { kind: "purchaseOrder", values })
    expect(again?.field).toBe("shipToId")
  })
})
