import { mkdirSync, writeFileSync } from "node:fs"
import { extractText, getDocumentProxy } from "unpdf"
import { beforeAll, describe, expect, it } from "vitest"
import { handleLabels } from "@/server/http/labels-handler"
import { APP, createOrganisation, join, TODAY, type Person } from "./browser"
import { itemValues, openShop, SAVE_ITEM, type Shop } from "./trade"

const SCAN = `query($at: PlaceInput!, $on: Day!, $scanned: String) { items(at: $at, on: $on, scanned: $scanned, first: 5) { rows { code barcode } } }`
const SEARCH = `query($at: PlaceInput!, $on: Day!, $search: String) { items(at: $at, on: $on, search: $search) { rows { code } } }`
const CLOSE = `mutation($at: PlaceInput!, $id: ID!, $closed: Boolean!) { setItemClosed(at: $at, id: $id, closed: $closed) }`
const EAN = "5901234123457"
const headersOf = ({ browser }: Person) => ({
  origin: APP,
  "sec-fetch-site": "same-origin",
  "x-keel-request": "1",
  "x-real-ip": browser.ip,
  cookie: [...browser.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
})

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
})
const save = (code: string, more: object = {}, id: string | null = null) =>
  shop.owner.browser.send(SAVE_ITEM, { at: shop.at, id, values: itemValues(code, more) })
const add = async (code: string, more: object = {}) =>
  (await save(code, more)).data!.saveItem as string
const scan = async (scanned: string, person = shop.owner, at: object = shop.at) => {
  const { rows } = await person.browser.do<{ rows: { code: string }[] }>(SCAN, {
    at,
    on: TODAY,
    scanned,
  })
  return rows.map((row) => row.code)
}

describe("the barcode of an item", () => {
  it("finds exactly that item, and its code works too", async () => {
    await add("SHIRT", { barcode: EAN })
    await add("SHIRT-2", { barcode: "0036000291452" })
    expect(await scan(EAN)).toEqual(["SHIRT"])
    expect(await scan("SHIRT")).toEqual(["SHIRT"])
    // Some scanners leave the first 0 away.
    expect(await scan("036000291452")).toEqual(["SHIRT-2"])
    expect(await scan("590123412345")).toEqual([])
    expect(await scan("SHIR")).toEqual([])
    const { rows } = await shop.owner.browser.do<{ rows: object[] }>(SEARCH, {
      at: shop.at,
      on: TODAY,
      search: "12341234",
    })
    expect(rows).toEqual([{ code: "SHIRT" }])
  })

  it("belongs to one item only", async () => {
    const twice = await save("COPY", { barcode: EAN })
    expect(twice.error?.code).toBe("CONFLICT")
    expect(twice.error?.message).toContain("SHIRT item already has this barcode")
    expect((await save("COPY", { barcode: "036000291452" })).error?.code).toBe("CONFLICT")
    const both = await Promise.all([
      save("RACE-1", { barcode: "RACE-CODE" }),
      save("RACE-2", { barcode: "RACE-CODE" }),
    ])
    expect(both.filter((answer) => answer.error).length).toBe(1)
    // Without one, they are not the same.
    await add("NONE-1")
    await add("NONE-2")
  })

  it("stays when it is left out, and goes when it is empty", async () => {
    const id = await add("KEEP", { barcode: "KEEP-1" })
    expect((await save("KEEP", { name: "Kept" }, id)).error).toBeUndefined()
    expect(await scan("KEEP-1")).toEqual(["KEEP"])
    expect((await save("KEEP", { barcode: "KEEP-1" }, id)).error).toBeUndefined()
    await save("KEEP", { barcode: "" }, id)
    expect(await scan("KEEP-1")).toEqual([])
    expect((await save("KEEP", { barcode: "no space" }, id)).error?.code).toBe("INVALID")
  })

  it("goes before a code that looks the same, and closed items stay out", async () => {
    await add("TWIN-9", {})
    const other = await add("TWIN-B", { barcode: "TWIN-9" })
    expect(await scan("TWIN-9")).toEqual(["TWIN-B"])
    await shop.owner.browser.do(CLOSE, { at: shop.at, id: other, closed: true })
    expect(await scan("TWIN-9")).toEqual(["TWIN-9"])
  })

  it("is not seen by another organisation, which may use the same", async () => {
    const other = await createOrganisation("Scan Strangers")
    expect(await scan(EAN, other.owner, other.at)).toEqual([])
    const same = await other.owner.browser.send(SAVE_ITEM, {
      at: other.at,
      values: itemValues("THEIRS", { barcode: EAN }),
    })
    expect(same.error).toBeUndefined()
  })
})

describe("labels", () => {
  const ask = (itemId: string, more: object = {}, person = shop.owner) =>
    handleLabels(
      new Request(`${APP}/api/labels`, {
        method: "POST",
        headers: headersOf(person),
        body: JSON.stringify({
          organisation: shop.place.slug,
          branch: null,
          itemId,
          count: 30,
          paper: "sheet",
          withPrice: true,
          ...more,
        }),
      })
    )
  const read = async (answer: Response, file: string) => {
    expect(answer.headers.get("content-type")).toBe("application/pdf")
    const pdf = new Uint8Array(await answer.arrayBuffer())
    mkdirSync(".local/pdf", { recursive: true })
    writeFileSync(`.local/pdf/${file}.pdf`, pdf)
    const found = await extractText(await getDocumentProxy(pdf), { mergePages: false })
    return { pages: found.totalPages, text: found.text.join("\n") }
  }

  it("fill the pages with the name, the number and the price with GST", async () => {
    const id = await add("LABEL", { barcode: "2000000000015", name: "பருத்தி saree" })
    const { pages, text } = await read(await ask(id), "labels-sheet")
    expect(pages).toBe(2)
    expect(text.match(/2000000000015/g)?.length).toBe(30)
    expect(text).toContain("₹2,100.00 with GST")
    const roll = await read(
      await ask(id, { paper: "roll", count: 3, withPrice: false }),
      "labels-roll"
    )
    expect(roll.pages).toBe(3)
    expect(roll.text).not.toContain("₹")
  })

  it("need a barcode, a sensible number and the right to see items", async () => {
    const bare = await add("BARE")
    expect((await ask(bare)).status).toBe(400)
    const id = await add("FEW", { barcode: "FEW-1" })
    for (const count of [0, 241, 1.5]) expect((await ask(id, { count })).status).toBe(400)
    const hr = await join(shop.place, "HR", "chennai", "Hema HR")
    expect((await ask(id, {}, hr)).status).toBe(403)
    const other = await createOrganisation("Label Strangers")
    expect(
      (await ask(id, { organisation: other.slug }, other.owner)).status
    ).toBeGreaterThanOrEqual(400)
  })
})
