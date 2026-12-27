import { beforeAll, describe, expect, it } from "vitest"
import {
  asDatabaseUser,
  createOrganisation,
  join,
  openBooks,
  SAVE_JOURNAL,
  sendJournal,
  SUBMIT_JOURNAL,
  superuser,
  TODAY,
  type TestOrganisation,
} from "./browser"

type Books = Awaited<ReturnType<typeof openBooks>>
type Trial = {
  debit: number
  credit: number
  rows: { name: string; debit: number; credit: number }[]
}

const TRIAL = `query($at: PlaceInput!, $on: Day!) { trialBalance(at: $at, on: $on) { debit credit rows { name debit credit } } }`
const JOURNAL = `query($at: PlaceInput!, $id: ID!) { journal(at: $at, id: $id) { status number reversedBy { number } reverses { number } } }`
const REVERSE = `mutation($at: PlaceInput!, $id: ID!, $date: Day!) { reverseJournal(at: $at, id: $id, date: $date) }`
const CLOSE = `mutation($at: PlaceInput!, $through: Day!) { closeBooks(at: $at, through: $through) }`
const dayBefore = (day: string, days = 1) =>
  new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10)

let place: TestOrganisation
let books: Books
beforeAll(async () => {
  place = await createOrganisation()
  books = await openBooks(place)
})

const trial = (at: object = place.at, on = TODAY) =>
  place.owner.browser.do<Trial>(TRIAL, { at, on })

describe("posting", () => {
  it("changes both accounts, gives a number, and keeps the books balanced", async () => {
    const { id, status } = await sendJournal(place.owner, place.at, books.values(125_050))
    expect(status).toBe("posted")
    const journal = await place.owner.browser.do<{ number: string }>(JOURNAL, {
      at: place.at,
      id,
    })
    expect(journal.number).toMatch(/^JV\/CHN\/\d\d-\d\d\/0001$/)
    const balance = await trial()
    expect(balance.rows).toEqual([
      { name: "Bank", debit: 0, credit: 125_050 },
      { name: "Rent", debit: 125_050, credit: 0 },
    ])
    expect(balance.debit).toBe(balance.credit)
  })
  it("refuses a journal that does not balance, and says by how much", async () => {
    const id = await place.owner.browser.do(SAVE_JOURNAL, {
      at: place.at,
      values: books.values(10_000, { lines: books.lines(10_000, 9_000) }),
    })
    const reply = await place.owner.browser.send(SUBMIT_JOURNAL, { at: place.at, id })
    expect(reply.error).toMatchObject({
      code: "INVALID",
      message: "The credits are short by ₹10.00.",
    })
  })
  it("posts once, however many times the button is pressed", async () => {
    const id = await place.owner.browser.do(SAVE_JOURNAL, {
      at: place.at,
      values: books.values(700),
    })
    const replies = await Promise.all(
      Array.from({ length: 5 }, () =>
        place.owner.browser.send(SUBMIT_JOURNAL, { at: place.at, id })
      )
    )
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
  })
  it("numbers journals without gaps when many are posted together", async () => {
    const other = await createOrganisation()
    const own = await openBooks(other)
    const sent = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        sendJournal(other.owner, other.at, own.values(100 + index))
      )
    )
    const numbers = await Promise.all(
      sent.map(({ id }) =>
        other.owner.browser.do<{ number: string }>(JOURNAL, { at: other.at, id })
      )
    )
    expect(
      numbers.map(({ number }) => Number(number.slice(-4))).sort((a, b) => a - b)
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })
  it("refuses amounts that are not whole paise, negative, or on both sides", async () => {
    for (const line of [{ debit: 10.5 }, { debit: -100 }, { debit: 100, credit: 100 }]) {
      const lines = [{ ...books.lines(100)[0], ...line }, books.lines(100)[1]]
      expect(
        (
          await place.owner.browser.send(SAVE_JOURNAL, {
            at: place.at,
            values: books.values(100, { lines }),
          })
        ).error
      ).toBeDefined()
    }
  })
  it("refuses another organisation's account", async () => {
    const other = await openBooks(await createOrganisation())
    const reply = await place.owner.browser.send(SAVE_JOURNAL, {
      at: place.at,
      values: books.values(100, { lines: other.lines(100) }),
    })
    expect(reply.error?.code).toBe("NOT_FOUND")
  })
})

describe("correcting", () => {
  it("a reversal cancels the first entry, once, and shows on both", async () => {
    const before = await trial()
    const { id } = await sendJournal(place.owner, place.at, books.values(4_200))
    const reversal = await place.owner.browser.do(REVERSE, {
      at: place.at,
      id,
      date: TODAY,
    })
    expect(
      (await place.owner.browser.send(REVERSE, { at: place.at, id, date: TODAY })).error
        ?.code
    ).toBe("CONFLICT")
    await place.owner.browser.do(SUBMIT_JOURNAL, { at: place.at, id: reversal })
    expect(await trial()).toEqual(before)
    expect(await place.owner.browser.do(JOURNAL, { at: place.at, id })).toMatchObject({
      reversedBy: { number: expect.any(String) },
    })
    expect(
      (await place.owner.browser.send(REVERSE, { at: place.at, id, date: TODAY })).error
        ?.code
    ).toBe("CONFLICT")
  })
  it("a reversal's amounts cannot be changed, nor a posted journal", async () => {
    const { id } = await sendJournal(place.owner, place.at, books.values(4_200))
    const reversal = await place.owner.browser.do(REVERSE, {
      at: place.at,
      id,
      date: TODAY,
    })
    expect(
      (
        await place.owner.browser.send(SAVE_JOURNAL, {
          at: place.at,
          id: reversal,
          values: books.values(1),
        })
      ).error?.code
    ).toBe("CONFLICT")
    expect(
      (
        await place.owner.browser.send(SAVE_JOURNAL, {
          at: place.at,
          id,
          values: books.values(1),
        })
      ).error?.code
    ).toBe("CONFLICT")
  })
})

describe("branches and roles", () => {
  it("an accountant of one branch cannot write or read another branch's journals", async () => {
    const accountant = await join(place, "Accountant", "madurai")
    expect(
      (
        await accountant.browser.send(SAVE_JOURNAL, {
          at: place.at,
          values: books.values(100),
        })
      ).error?.code
    ).toBe("NOT_ALLOWED")
    const { id } = await sendJournal(place.owner, place.at, books.values(900))
    expect(
      (await accountant.browser.send(JOURNAL, { at: place.at, id })).error?.code
    ).toBe("NOT_FOUND")
    expect(
      (await accountant.browser.send(SUBMIT_JOURNAL, { at: place.at, id })).error?.code
    ).toBe("NOT_FOUND")
    expect(
      (await accountant.browser.do<Trial>(TRIAL, { at: place.at, on: TODAY })).rows
    ).toEqual([])
    expect(
      (await accountant.browser.send(CLOSE, { at: place.at, through: dayBefore(TODAY) }))
        .error?.code
    ).toBe("NOT_ALLOWED")
  })
  it("each branch balances by itself", async () => {
    await sendJournal(
      place.owner,
      place.at,
      books.values(3_300, { branchId: place.branchId("madurai") })
    )
    const madurai = await trial({ ...place.at, branch: "madurai" })
    expect(madurai).toMatchObject({ debit: 3_300, credit: 3_300 })
  })
  it("someone without accounting rights sees nothing", async () => {
    const viewer = await join(place, "Viewer")
    expect(
      (await viewer.browser.send(TRIAL, { at: place.at, on: TODAY })).error?.code
    ).toBe("NOT_ALLOWED")
  })
})

describe("closing the books", () => {
  it("stops posting to closed days, even for an entry already on its way", async () => {
    const shop = await createOrganisation()
    const own = await openBooks(shop)
    const day = dayBefore(TODAY, 5)
    const draft = await shop.owner.browser.do(SAVE_JOURNAL, {
      at: shop.at,
      values: own.values(100, { date: day }),
    })
    await sendJournal(shop.owner, shop.at, own.values(500, { date: day }))
    await shop.owner.browser.do(CLOSE, { at: shop.at, through: day })
    expect(
      (await shop.owner.browser.send(SUBMIT_JOURNAL, { at: shop.at, id: draft })).error
    ).toMatchObject({ code: "CONFLICT", field: "date" })
    expect(
      (
        await sendJournal(
          shop.owner,
          shop.at,
          own.values(100, { date: dayBefore(TODAY, 4) })
        )
      ).status
    ).toBe("posted")
  })
  it("cannot close today or go backwards", async () => {
    const shop = await createOrganisation()
    expect(
      (await shop.owner.browser.send(CLOSE, { at: shop.at, through: TODAY })).error?.field
    ).toBe("through")
    await shop.owner.browser.do(CLOSE, { at: shop.at, through: dayBefore(TODAY, 3) })
    expect(
      (
        await shop.owner.browser.send(CLOSE, {
          at: shop.at,
          through: dayBefore(TODAY, 4),
        })
      ).error?.field
    ).toBe("through")
  })
  it("never lets an entry slip in while the books are being closed", async () => {
    const shop = await createOrganisation()
    const own = await openBooks(shop)
    const day = dayBefore(TODAY, 2)
    const ids = await Promise.all(
      Array.from({ length: 6 }, () =>
        shop.owner.browser.do(SAVE_JOURNAL, {
          at: shop.at,
          values: own.values(100, { date: day }),
        })
      )
    )
    const [, ...sent] = await Promise.all([
      shop.owner.browser.send(CLOSE, { at: shop.at, through: day }),
      ...ids.map((id) => shop.owner.browser.send(SUBMIT_JOURNAL, { at: shop.at, id })),
    ])
    const posted = sent.filter((reply) => !reply.error).length
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select count(*)::int as late from journal_entries e join organisations o on o.id = e.org_id
         join audit_log a on a.org_id = o.id and a.action = 'books.closed'
         where o.slug = $1 and e.date <= o.closed_through and e.posted_at > a.at`,
        [shop.slug]
      )
      expect(rows[0].late).toBe(0)
      const count = await client.query(
        `select count(*)::int as n from journal_entries e join organisations o on o.id = e.org_id where o.slug = $1`,
        [shop.slug]
      )
      expect(count.rows[0].n).toBe(posted)
    })
  })
})

describe("years", () => {
  it("income and expenses start again in April, and last year's result is kept", async () => {
    const shop = await createOrganisation()
    const own = await openBooks(shop)
    const start =
      Number(TODAY.slice(5, 7)) >= 4
        ? Number(TODAY.slice(0, 4))
        : Number(TODAY.slice(0, 4)) - 1
    await sendJournal(shop.owner, shop.at, own.values(8_000, { date: `${start}-03-31` }))
    await sendJournal(shop.owner, shop.at, own.values(500, { date: `${start}-04-01` }))
    const now = await shop.owner.browser.do<Trial>(TRIAL, { at: shop.at, on: TODAY })
    expect(now.rows).toEqual([
      { name: "Bank", debit: 0, credit: 8_500 },
      { name: "Profit kept from earlier years", debit: 8_000, credit: 0 },
      { name: "Rent", debit: 500, credit: 0 },
    ])
  })
})

describe("the statement of an account", () => {
  const STATEMENT = `query($at: PlaceInput!, $id: ID!, $from: Day!, $to: Day!, $after: String) {
    accountStatement(at: $at, accountId: $id, from: $from, to: $to, after: $after) { opening closing nextCursor rows { debit credit balance } } }`
  type Statement = {
    opening: number
    closing: number
    nextCursor: string | null
    rows: { debit: number; credit: number; balance: number }[]
  }

  it("runs from the opening to the closing balance, across pages", async () => {
    const shop = await createOrganisation()
    const own = await openBooks(shop)
    await sendJournal(
      shop.owner,
      shop.at,
      own.values(1_000, { date: dayBefore(TODAY, 10) })
    )
    for (let index = 0; index < 53; index++)
      await sendJournal(shop.owner, shop.at, own.values(100))
    const variables = {
      at: shop.at,
      id: own.account("Bank"),
      from: dayBefore(TODAY),
      to: TODAY,
    }
    const first = await shop.owner.browser.do<Statement>(STATEMENT, variables)
    const second = await shop.owner.browser.do<Statement>(STATEMENT, {
      ...variables,
      after: first.nextCursor,
    })
    const rows = [...first.rows, ...second.rows]
    expect(rows).toHaveLength(53)
    expect(second.nextCursor).toBeNull()
    expect(first.opening).toBe(-1_000)
    rows.reduce((balance, row) => {
      expect(row.balance).toBe(balance + row.debit - row.credit)
      return row.balance
    }, first.opening)
    expect(rows.at(-1)?.balance).toBe(first.closing)
  })
})

describe("PostgreSQL itself", () => {
  /** Runs SQL as the app's own login, as if the app had a serious mistake. */
  const asApp = (work: string[], commit = true) =>
    asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
      const ids = await new Promise<Record<string, string>>((resolve, reject) => {
        superuser(async (admin) => {
          const { rows } = await admin.query(
            `select o.id as org, b.id as branch, u.id as person from organisations o join branches b on b.org_id = o.id
            join users u on u.id = o.created_by where o.slug = $1 and b.slug = 'chennai'`,
            [place.slug]
          )
          resolve(rows[0])
        }).catch(reject)
      })
      await client.query("begin")
      await client.query(
        `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true), set_config('app.branch_ids', 'all', true)`,
        [ids.person, ids.org]
      )
      for (const sql of work) {
        await client.query(
          sql
            .replaceAll("$org", `'${ids.org}'`)
            .replaceAll("$branch", `'${ids.branch}'`)
            .replaceAll("$rent", `'${books.account("Rent")}'`)
            .replaceAll("$bank", `'${books.account("Bank")}'`)
        )
      }
      await client.query(commit ? "commit" : "rollback")
    })
  const ENTRY = `insert into journal_entries (id, org_id, branch_id, number, date, memo, source_type, source_id, posted_by)
    values ('00000000-0000-7000-8000-00000000000A', $org, $branch, 'X-1', current_date, 'x', 'x', uuidv7(), uuidv7())`
  const line = (number: number, account: string, debit: number, credit: number) =>
    `insert into journal_lines (org_id, entry_id, line_number, branch_id, account_id, debit, credit)
     values ($org, '00000000-0000-7000-8000-00000000000A', ${number}, $branch, ${account}, ${debit}, ${credit})`

  it("refuses an entry that does not balance, or has no lines", async () => {
    await expect(
      asApp([ENTRY, line(1, "$rent", 100, 0), line(2, "$bank", 0, 99)])
    ).rejects.toThrow(/does not balance/)
    await expect(asApp([ENTRY])).rejects.toThrow(/does not balance/)
  })
  it("refuses to add lines to an entry that is already posted", async () => {
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select e.id, e.org_id, e.branch_id from journal_entries e join organisations o on o.id = e.org_id where o.slug = $1 limit 1`,
        [place.slug]
      )
      const add = `insert into journal_lines (org_id, entry_id, line_number, branch_id, account_id, debit, credit) values ('${rows[0].org_id}', '${rows[0].id}', 90, '${rows[0].branch_id}', $rent, 5, 0)`
      await expect(asApp([add])).rejects.toThrow(/cannot get more lines/)
    })
  })
  it("refuses to change or delete posted entries, even for the table owner", async () => {
    for (const sql of [
      `update journal_lines set debit = debit + 1`,
      `delete from journal_entries`,
    ]) {
      await expect(asApp([sql])).rejects.toThrow(/permission denied/)
    }
    for (const sql of [
      `update journal_lines set debit = 1`,
      `delete from journal_lines`,
      `truncate journal_entries cascade`,
    ]) {
      await expect(
        asDatabaseUser(process.env.TEST_OWNER_URL!, (client) => client.query(sql))
      ).rejects.toThrow(/can only be added to/)
    }
  })
  it("refuses to mark a journal as posted without a ledger entry", async () => {
    await place.owner.browser.do(SAVE_JOURNAL, {
      at: place.at,
      values: books.values(100),
    })
    await expect(
      asApp([`update journals set status = 'posted' where status = 'draft'`])
    ).rejects.toThrow(/exactly when it has a ledger entry/)
  })
  it("every entry in the whole database balances", async () => {
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select entry_id from journal_lines group by entry_id, branch_id having sum(debit) <> sum(credit)`
      )
      expect(rows).toEqual([])
    })
  })
})
