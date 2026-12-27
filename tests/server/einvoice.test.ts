import { extractText, getDocumentProxy } from "unpdf"
import { beforeAll, describe, expect, it } from "vitest"
import { handlePaper } from "@/server/http/papers-handler"
import { APP, join } from "./browser"
import { contactValues, gstin, openShop, TN_GSTIN, type Shop } from "./trade"

const FILE = `mutation($at: PlaceInput!, $documentId: ID!, $transport: TransportInput) { einvoiceFile(at: $at, documentId: $documentId, transport: $transport) }`
const SAVE_IRN = `mutation($at: PlaceInput!, $documentId: ID!, $irn: String!, $ackNumber: String!, $ackDate: Day!, $signedQr: String!, $ewayBill: String!) {
  recordEinvoice(at: $at, documentId: $documentId, irn: $irn, ackNumber: $ackNumber, ackDate: $ackDate, signedQr: $signedQr, ewayBill: $ewayBill) }`
const BRANCH = `mutation($at: PlaceInput!, $id: ID!, $values: BranchInput!) { updateBranch(at: $at, id: $id, values: $values) }`
const CONTACT = `mutation($at: PlaceInput!, $id: ID, $values: ContactInput!) { saveContact(at: $at, id: $id, values: $values) }`

let shop: Shop
let bare: string
let invoice: string

const file = (documentId: string, transport?: object, person = shop.owner) =>
  person.browser.send(FILE, { at: shop.at, documentId, transport })

beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 10, 100_000)
  bare = (await shop.sell(shop.known.saree, 1, 200_000)).id
  await shop.owner.browser.do(BRANCH, {
    at: shop.at,
    id: shop.place.branchId("chennai"),
    values: {
      name: "Chennai",
      code: "CHN",
      stateCode: "33",
      gstin: TN_GSTIN,
      address: "12 North Street, Salem 636001",
    },
  })
  await shop.owner.browser.do(CONTACT, {
    at: shop.at,
    id: shop.known.customer,
    values: contactValues("Lakshmi Stores", {
      gstin: gstin("33BBBBB1111B1Z"),
      address: "4 Car Street, Madurai - 625001",
    }),
  })
  // Addresses are kept as they were on the day, so this invoice has the new ones.
  invoice = (await shop.sell(shop.known.saree, 2, 200_000)).id
})

describe("an e-invoice", () => {
  it("says what is missing before a file is made", async () => {
    const reply = await file(bare)
    expect(reply.error?.message).toContain("PIN code to the address of the branch")
  })

  it("is written with the portal's own field names", async () => {
    const reply = await file(invoice, {
      distance: 160,
      vehicleNumber: "tn01ab1234",
      transporterGstin: "",
    })
    expect(reply.error).toBeUndefined()
    const [made] = JSON.parse(reply.data!.einvoiceFile as string)
    expect(made).toMatchObject({
      Version: "1.1",
      TranDtls: { TaxSch: "GST", SupTyp: "B2B" },
      DocDtls: { Typ: "INV" },
      SellerDtls: { Gstin: TN_GSTIN, Loc: "Salem", Pin: 636001, Stcd: "33" },
      BuyerDtls: { Loc: "Madurai", Pin: 625001, Pos: "33" },
      ItemList: [
        {
          SlNo: "1",
          IsServc: "N",
          HsnCd: "5407",
          Qty: 2,
          Unit: "PCS",
          UnitPrice: 2000,
          AssAmt: 4000,
          GstRt: 5,
          CgstAmt: 100,
          SgstAmt: 100,
          TotItemVal: 4200,
        },
      ],
      ValDtls: { AssVal: 4000, TotInvVal: 4200 },
      EwbDtls: { Distance: 160, VehNo: "TN01AB1234", TransMode: "1" },
    })
    expect(made.DocDtls.Dt).toMatch(/^\d\d\/\d\d\/\d{4}$/)
  })

  it("prints the portal's number and QR code on the invoice", async () => {
    const given = {
      at: shop.at,
      documentId: invoice,
      irn: "a".repeat(64),
      ackNumber: "112010000002315",
      ackDate: "2026-04-01",
      signedQr: "header.payload.signature-of-the-portal",
      ewayBill: "331000000001",
    }
    await shop.owner.browser.do(SAVE_IRN, given)
    const cookie = [...shop.owner.browser.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ")
    const response = await handlePaper(
      new Request(`${APP}/api/papers/${invoice}`, {
        method: "POST",
        headers: {
          origin: APP,
          "sec-fetch-site": "same-origin",
          "x-keel-request": "1",
          cookie,
        },
        body: JSON.stringify({
          organisation: shop.place.slug,
          choices: { dueDate: true, payment: false, signature: false, color: true },
        }),
      }),
      invoice
    )
    const { text } = await extractText(
      await getDocumentProxy(new Uint8Array(await response.arrayBuffer())),
      { mergePages: true }
    )
    expect(text).toContain("112010000002315")
    expect(text).toContain("331000000001")
  })

  it("is only for those who may write invoices", async () => {
    const reader = await join(shop.place, "Viewer", "chennai")
    expect((await file(invoice, undefined, reader)).error?.code).toBe("NOT_ALLOWED")
  })
})
