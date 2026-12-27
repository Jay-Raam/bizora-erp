import { beforeAll, describe, expect, it } from "vitest"
import { todayInIndia } from "@/shared/dates"
import { join } from "./browser"
import { openShop, type Shop } from "./trade"

const PAY = `mutation($at: PlaceInput!, $kind: PaymentKind!, $values: PaymentInput!) { recordPayment(at: $at, kind: $kind, values: $values) { id } }`
const CANCEL_PAYMENT = `mutation($at: PlaceInput!, $id: ID!) { cancelPayment(at: $at, id: $id) }`
const REFUND = `mutation($at: PlaceInput!, $paymentId: ID!, $amount: Paise!, $date: Day!, $accountId: ID!) {
  refundAdvance(at: $at, paymentId: $paymentId, amount: $amount, date: $date, accountId: $accountId) }`
const CANCEL_REFUND = `mutation($at: PlaceInput!, $id: ID!) { cancelRefund(at: $at, id: $id) }`
const ONE = `query($at: PlaceInput!, $id: ID!) { payment(at: $at, id: $id) { used refunds { id amount cancelled } } }`

type Payment = {
  used: number
  refunds: { id: string; amount: number; cancelled: boolean }[]
}

const today = todayInIndia()
let shop: Shop
let advance: string

const payment = () => shop.owner.browser.do<Payment>(ONE, { at: shop.at, id: advance })
const refund = (amount: number, person = shop.owner) =>
  person.browser.send(REFUND, {
    at: shop.at,
    paymentId: advance,
    amount,
    date: today,
    accountId: shop.known.bank,
  })

beforeAll(async () => {
  shop = await openShop()
  const reply = await shop.owner.browser.do<{ id: string }>(PAY, {
    at: shop.at,
    kind: "received",
    values: shop.payment(shop.known.customer, 500_000, []),
  })
  advance = reply.id
})

describe("giving back an advance", () => {
  it("leaves the bank, and no more than what is unused", async () => {
    const bank = await shop.balance("Bank")
    const owed = await shop.balance("Receivables")
    expect((await refund(600_000)).error?.field).toBe("amount")
    expect((await refund(200_000)).error).toBeUndefined()
    expect(await shop.balance("Bank")).toBe(bank - 200_000)
    expect(await shop.balance("Receivables")).toBe(owed + 200_000)
    expect((await payment()).used).toBe(200_000)

    // The receipt cannot be taken back while part of it was given back.
    const early = await shop.owner.browser.send(CANCEL_PAYMENT, {
      at: shop.at,
      id: advance,
    })
    expect(early.error?.code).toBe("CONFLICT")

    const [given] = (await payment()).refunds
    await shop.owner.browser.do(CANCEL_REFUND, { at: shop.at, id: given.id })
    expect(await shop.balance("Bank")).toBe(bank)
    expect(await payment()).toMatchObject({ used: 0, refunds: [{ cancelled: true }] })
  })

  it("takes the right to approve payments, not only to record receipts", async () => {
    const sales = await join(shop.place, "Sales", "chennai")
    expect((await refund(1_000, sales)).error?.code).toBe("NOT_ALLOWED")
  })
})
