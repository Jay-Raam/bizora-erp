import { beforeAll, describe, expect, it } from "vitest"
import { handleRead } from "@/server/http/v1-handler"
import { APP, createOrganisation, join } from "./browser"
import { openShop, type Shop } from "./trade"

const CREATE = `mutation($at: PlaceInput!, $name: String!) { createApiKey(at: $at, name: $name) }`
const LIST = `query($at: PlaceInput!) { apiKeys(at: $at) { id name starts lastUsedAt } }`
const REVOKE = `mutation($at: PlaceInput!, $id: ID!) { revokeApiKey(at: $at, id: $id) }`

let shop: Shop
let key: string

const read = async (resource: string, bearer = key, query = "") => {
  const response = await handleRead(
    new Request(`${APP}/api/v1/${resource}${query}`, {
      headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
    }),
    resource
  )
  return { status: response.status, body: await response.json() }
}
const names = (body: { rows: { name: string }[] }) => body.rows.map((row) => row.name)

beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 5, 100_000)
  await shop.sell(shop.known.saree, 1, 200_000)
  key = await shop.owner.browser.do<string>(CREATE, {
    at: shop.at,
    name: "Accounting software",
  })
})

describe("an access key", () => {
  it("is shown once, and only its start is listed", async () => {
    expect(key).toMatch(/^bz_[\w-]{40,}$/)
    const [listed] = await shop.owner.browser.do<{ starts: string }[]>(LIST, {
      at: shop.at,
    })
    expect(listed.starts).toBe(key.slice(0, 10))
  })

  it("reads records, page by page", async () => {
    const customers = await read("customers")
    expect(customers.status).toBe(200)
    expect(names(customers.body)).toContain("Lakshmi Stores")
    expect(customers.body.rows[0]).not.toHaveProperty("sortValue")
    const first = await read("items", key, "?first=1")
    expect(first.body.rows).toHaveLength(1)
    expect(first.body.nextCursor).toBeTruthy()
    expect((await read("invoices")).body.total).toBe(1)
    expect((await read("bills")).body.total).toBe(1)
    expect((await read("vendors")).status).toBe(200)
  })

  it("opens nothing without the whole key, or for another address", async () => {
    expect((await read("customers", "")).status).toBe(401)
    expect((await read("customers", `${key.slice(0, -1)}x`)).status).toBe(401)
    expect((await read("salaries")).status).toBe(404)
    expect((await read("constructor")).status).toBe(404)
  })

  it("reaches only its own organisation", async () => {
    const other = await createOrganisation("Other Mills")
    const theirs = await other.owner.browser.do<string>(CREATE, {
      at: other.at,
      name: "Their software",
    })
    expect((await read("customers", theirs)).body.rows).toEqual([])
  })

  it("is made only by those with the right, and stops when switched off", async () => {
    const sales = await join(shop.place, "Sales", "chennai")
    const refused = await sales.browser.send(CREATE, { at: shop.at, name: "Mine" })
    expect(refused.error?.code).toBe("NOT_ALLOWED")

    const [listed] = await shop.owner.browser.do<{ id: string }[]>(LIST, {
      at: shop.at,
    })
    await shop.owner.browser.do(REVOKE, { at: shop.at, id: listed.id })
    expect((await read("customers")).status).toBe(401)
  })
})
