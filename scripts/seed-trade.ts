import { and, eq } from "drizzle-orm"
import { authDatabase } from "@/server/db/client"
import { accounts, branches, documents, items, users } from "@/server/db/schema"
import { inWorkspace, type Workspace } from "@/server/modules/access/workspace"
import { saveApprovalRule } from "@/server/modules/approvals/approval-rules.service"
import { saveContact } from "@/server/modules/contacts/contacts.service"
import {
  createNote,
  saveDocument,
  submitDocument,
  type WritableKind,
} from "@/server/modules/documents/documents.service"
import { loadLines } from "@/server/modules/documents/posting"
import { saveItem } from "@/server/modules/items/items.service"
import { recordPayment } from "@/server/modules/payments/payments.service"
import { adjustStock } from "@/server/modules/stock/adjustments.service"
import { sendTransfer } from "@/server/modules/stock/transfers.service"
import type { Session } from "@/server/security/sessions"
import { addDays, todayInIndia } from "@/shared/dates"
import { gstinCheckCharacter, STATES } from "@/shared/india"
import { toPaise } from "@/shared/money"

const ORGANISATION = "meenakshi-textiles"
const CLIENT = { ip: null, userAgent: "Sample data" }
const TODAY = todayInIndia()
const LAW_STARTED = "2017-07-01"

/** [code, name, unit, HSN, selling rate, buying rate, GST %, opening stock in Chennai, order again at] */
const ITEMS = [
  ["SAR-KAN", "Kanchipuram silk saree", "pcs", "5007", 8_500, 5_900, 5, 40, 10],
  ["SAR-COT", "Cotton saree, checked", "pcs", "5208", 1_450, 890, 5, 160, 40],
  ["DHO-COT", "Cotton dhoti, 4 metres", "pcs", "5208", 620, 380, 5, 220, 50],
  ["SHI-LIN", "Linen shirting", "m", "5309", 540, 345, 5, 480, 100],
  ["SUI-WOO", "Wool suiting", "m", "5112", 1_180, 790, 5, 60, 80],
  ["TOW-BAT", "Bath towel", "pcs", "6302", 340, 205, 5, 300, 60],
  ["BUT-SHE", "Shell buttons, box of 144", "box", "9606", 480, 290, 18, 45, 15],
  ["TAI-SER", "Tailoring", "pcs", "9988", 250, 0, 5, 0, 0],
] as const

/** [name, state, GSTIN middle or "" when not registered, days to pay] */
const CUSTOMERS = [
  ["Lakshmi Silks", "Tamil Nadu", "AABCL1234K1Z", 30],
  ["Sri Murugan Stores", "Tamil Nadu", "AAACS5678M1Z", 15],
  ["Bangalore Boutique", "Karnataka", "AACCB4321N1Z", 30],
  ["Kerala Handlooms", "Kerala", "AAECK8765P1Z", 45],
  ["Anitha Tailors", "Tamil Nadu", "", 7],
] as const
const VENDORS = [
  ["Erode Weavers", "Tamil Nadu", "AABCE2345Q1Z", 30],
  ["Surat Mills", "Gujarat", "AAACM6789R1Z", 45],
  ["Building owner, Mint Street", "Tamil Nadu", "", 5],
] as const

const stateCode = (name: string) => STATES.find((state) => state.name === name)!.code

/** Adds customers, items, documents and payments, unless someone already works with items. */
export async function addTrade(owner: Session) {
  const work = <Result>(job: (workspace: Workspace) => Promise<Result>) =>
    inWorkspace(owner, CLIENT, { organisation: ORGANISATION }, "member", job)
  const isFresh = await work(async ({ tx, access }) => {
    const count = await tx.$count(items, eq(items.orgId, access.organisation.id))
    return count === 0 && access.organisation.createdBy === owner.userId
  }).catch(() => false)
  if (!isFresh) return

  const places = await work(async ({ access }) => access.branches)
  const branch = (slug: string) => places.find((entry) => entry.slug === slug)!.id
  await work(addAddresses)
  const account = await work(async ({ tx, access }) => {
    const all = await tx
      .select()
      .from(accounts)
      .where(eq(accounts.orgId, access.organisation.id))
    return (name: string) => all.find((entry) => entry.name === name)!.id
  })

  const item = new Map<string, string>()
  for (const [code, name, unit, hsn, sale, buy, gst, , reorder] of ITEMS) {
    const isService = hsn === "9988"
    const id = await work((workspace) =>
      saveItem(workspace, null, {
        code,
        name,
        unit,
        hsn,
        kind: isService ? "service" : "goods",
        saleRate: toPaise(sale),
        purchaseRate: toPaise(buy),
        tracksStock: !isService,
        reorderLevel: reorder * 1000,
        gstRate: gst * 100,
        gstFrom: LAW_STARTED,
      })
    )
    item.set(code, id)
  }

  const contact = new Map<string, { id: string; state: string }>()
  for (const [list, isCustomer] of [
    [CUSTOMERS, true],
    [VENDORS, false],
  ] as const) {
    for (const [name, state, gstin, termsDays] of list) {
      const code = stateCode(state)
      const id = await work((workspace) =>
        saveContact(workspace, null, {
          name,
          isCustomer,
          isVendor: !isCustomer,
          gstin: gstin && code + gstin + gstinCheckCharacter(code + gstin),
          stateCode: code,
          address: `Main Road, ${state}`,
          email: "",
          phone: "",
          termsDays,
        })
      )
      contact.set(name, { id, state: code })
    }
  }

  await work((workspace) =>
    adjustStock(workspace, {
      branchId: branch("chennai"),
      date: addDays(TODAY, -45),
      reason: "Opening stock",
      accountId: account("Owner's capital"),
      lines: ITEMS.filter(([, , , , , , , opening]) => opening > 0).map(
        ([code, , , , , buy, , opening]) => ({
          itemId: item.get(code)!,
          quantity: opening * 1000,
          unitCost: toPaise(buy),
        })
      ),
    })
  )

  type Line =
    [code: string, quantity: number, rate: number] | [cost: string, rate: number]
  async function write(
    kind: WritableKind,
    who: string,
    daysAgo: number,
    lines: Line[],
    { place = "chennai", reference = "", terms = 30, issue = true } = {}
  ) {
    const party = contact.get(who)!
    const date = addDays(TODAY, -daysAgo)
    return work(async (workspace) => {
      const id = await saveDocument(workspace, kind, null, {
        branchId: branch(place),
        contactId: party.id,
        date,
        dueDate: addDays(date, terms),
        placeOfSupply: party.state,
        reference,
        reverseCharge: false,
        notes: "",
        lines: lines.map((line) =>
          line.length === 3
            ? {
                itemId: item.get(line[0])!,
                accountId: null,
                description: "",
                hsn: "",
                quantity: line[1] * 1000,
                rate: toPaise(line[2]),
                discount: 0,
                gstRate: 0,
              }
            : {
                itemId: null,
                accountId: account(line[0]),
                description: line[0],
                hsn: "",
                quantity: 1000,
                rate: toPaise(line[1]),
                discount: 0,
                gstRate: 0,
              }
        ),
      })
      if (issue) await submitDocument(workspace, id)
      return id
    })
  }
  async function pay(
    kind: "received" | "paid",
    who: string,
    daysAgo: number,
    id: string,
    share = 1
  ) {
    await work(async (workspace) => {
      const [document] = await workspace.tx
        .select()
        .from(documents)
        .where(eq(documents.id, id))
      const amount = Math.round(document.total * share)
      await recordPayment(workspace, kind, {
        branchId: document.branchId,
        contactId: contact.get(who)!.id,
        date: addDays(TODAY, -daysAgo),
        amount,
        accountId: account("Bank"),
        reference: "NEFT",
        settles: [{ documentId: id, amount, tds: 0 }],
      })
    })
  }

  const silk = await write(
    "bill",
    "Erode Weavers",
    38,
    [
      ["SAR-KAN", 20, 6_100],
      ["DHO-COT", 100, 375],
    ],
    { reference: "EW/2291" }
  )
  await pay("paid", "Erode Weavers", 10, silk)
  await write(
    "bill",
    "Surat Mills",
    24,
    [
      ["SHI-LIN", 300, 338],
      ["BUT-SHE", 20, 285],
    ],
    { reference: "SM-10877", terms: 45 }
  )
  await write("bill", "Building owner, Mint Street", 3, [["Rent", 85_000]], {
    reference: "Rent, this month",
    terms: 5,
  })

  const paid = await write("invoice", "Lakshmi Silks", 36, [
    ["SAR-KAN", 12, 8_500],
    ["TAI-SER", 12, 250],
  ])
  await pay("received", "Lakshmi Silks", 8, paid)
  const part = await write(
    "invoice",
    "Bangalore Boutique",
    28,
    [
      ["SAR-KAN", 8, 8_300],
      ["SHI-LIN", 60, 540],
    ],
    { terms: 40 }
  )
  await pay("received", "Bangalore Boutique", 5, part, 0.4)
  await write(
    "invoice",
    "Sri Murugan Stores",
    33,
    [
      ["SAR-COT", 40, 1_420],
      ["DHO-COT", 60, 610],
    ],
    { terms: 15 }
  )
  await write(
    "invoice",
    "Kerala Handlooms",
    20,
    [
      ["DHO-COT", 80, 600],
      ["TOW-BAT", 100, 330],
    ],
    { terms: 45 }
  )
  await write(
    "invoice",
    "Anitha Tailors",
    6,
    [
      ["BUT-SHE", 12, 480],
      ["SUI-WOO", 22, 1_180],
    ],
    { terms: 21 }
  )
  const returned = await write(
    "invoice",
    "Sri Murugan Stores",
    9,
    [["TOW-BAT", 60, 340]],
    { terms: 15 }
  )
  await work(async (workspace) => {
    const [line] = await loadLines(workspace, returned)
    await createNote(workspace, returned, {
      date: addDays(TODAY, -2),
      reason: "Ten towels had loose threads",
      returnsStock: true,
      lines: [{ lineId: line.id, quantity: 10_000 }],
    })
  })
  await write("invoice", "Lakshmi Silks", 0, [["SAR-COT", 24, 1_450]], { issue: false })
  await write(
    "quote",
    "Kerala Handlooms",
    4,
    [
      ["SAR-KAN", 10, 8_350],
      ["SAR-COT", 50, 1_400],
    ],
    { terms: 15 }
  )
  await write("purchaseOrder", "Surat Mills", 1, [["SUI-WOO", 150, 780]], { terms: 14 })

  for (const [to, lines] of [
    [
      "madurai",
      [
        ["SAR-COT", 30],
        ["TOW-BAT", 40],
      ],
    ],
    ["bengaluru", [["SAR-KAN", 6]]],
  ] as const) {
    await work((workspace) =>
      sendTransfer(workspace, {
        fromBranchId: branch("chennai"),
        toBranchId: branch(to),
        date: addDays(TODAY, -1),
        notes: "",
        lines: lines.map(([code, quantity]) => ({
          itemId: item.get(code)!,
          quantity: quantity * 1000,
        })),
      })
    )
  }
  await work((workspace) =>
    saveApprovalRule(workspace, null, {
      kind: "bill",
      name: "Bills above ₹1,00,000",
      active: true,
      conditions: [{ fact: "amount", is: "above", paise: toPaise(1_00_000) }],
      steps: [{ approvers: [{ type: "right" }], needs: "one", timeLimit: null }],
    })
  )
  console.log("Added sample customers, items, invoices, bills and payments.")
}

/** Sample branches made before addresses existed have none. */
async function addAddresses({ tx, access }: Workspace) {
  const ADDRESSES: Record<string, string> = {
    chennai: "14 Mint Street, Sowcarpet, Chennai 600079",
    madurai: "82 South Masi Street, Madurai 625001",
    bengaluru: "27 Chickpet Main Road, Bengaluru 560053",
  }
  for (const [slug, address] of Object.entries(ADDRESSES)) {
    await tx
      .update(branches)
      .set({ address })
      .where(
        and(
          eq(branches.orgId, access.organisation.id),
          eq(branches.slug, slug),
          eq(branches.address, "")
        )
      )
  }
}

export async function findSampleOwner(): Promise<string | undefined> {
  const [owner] = await authDatabase()
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, "meena@example.com"))
  return owner?.id
}
