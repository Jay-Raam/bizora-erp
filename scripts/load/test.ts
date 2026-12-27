import { spawn } from "node:child_process"
import { setTimeout as rest } from "node:timers/promises"
import type { TypedDocumentNode } from "@graphql-typed-document-node/core"
import * as api from "@/graphql/generated/graphql"
import { closeDatabases } from "@/server/db/client"
import { REQUEST_HEADER } from "@/shared/app"
import { addDays, startOfMonth, todayInIndia } from "@/shared/dates"
import {
  createDatabase,
  localUrl,
  runMigrations,
  startLocalPostgres,
} from "../local-postgres"
import { prepareData, type LoadPlace } from "./data"

/**
 * Measures the built app with two years of data and many people at once. Build it first with
 * `pnpm build`. Give the number of people and seconds: `pnpm load 20 40`.
 *
 * Every person waits a little between two clicks, as people do, but far less than they would.
 */

const [people = 20, seconds = 40] = process.argv.slice(2).map(Number)
const PAUSE = 300
const POSTGRES_PORT = 5433
const DATABASE = "keel_load"
const PORT = 3200
const APP = `http://localhost:${PORT}`

/** 95 of 100 requests have to be faster than this, in milliseconds. */
const TARGETS = { read: 150, post: 300, report: 1000 } as const
type Kind = keyof typeof TARGETS

type Send = <Result, Variables>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables
) => Promise<Result>
type Step = {
  name: string
  kind: Kind
  /** How often it comes, beside the others. */
  weight: number
  run: (send: Send, place: LoadPlace) => Promise<unknown>
}

const pick = <Value>(values: Value[]) => values[Math.floor(Math.random() * values.length)]
const TODAY = todayInIndia()
const at = (place: LoadPlace) => ({ organisation: place.organisation })
const invoices = {
  kind: "invoice",
  first: 25,
  sort: { field: "date", descending: true },
} as const

const report = (id: api.ReportId, from = startOfMonth(TODAY)): Step => ({
  name: `report ${id}`,
  kind: "report",
  weight: 0.25,
  run: (send, place) =>
    send(api.ReportDocument, {
      at: at(place),
      request: { id, from, to: TODAY, view: "one", contactId: null },
    }),
})

const STEPS: Step[] = [
  {
    name: "invoice list",
    kind: "read",
    weight: 8,
    run: (send, place) => send(api.DocumentsDocument, { at: at(place), ...invoices }),
  },
  {
    name: "invoice list, second page",
    kind: "read",
    weight: 3,
    run: async (send, place) => {
      const { documents } = await send(api.DocumentsDocument, {
        at: at(place),
        ...invoices,
      })
      return send(api.DocumentsDocument, {
        at: at(place),
        ...invoices,
        after: documents.nextCursor,
      })
    },
  },
  {
    name: "search invoices",
    kind: "read",
    weight: 3,
    run: (send, place) =>
      send(api.DocumentsDocument, {
        at: at(place),
        ...invoices,
        search: `Customer 0${1000 + Math.floor(Math.random() * 4000)}`,
      }),
  },
  {
    name: "one invoice",
    kind: "read",
    weight: 8,
    run: (send, place) =>
      send(api.DocumentDocument, { at: at(place), id: pick(place.invoiceIds) }),
  },
  {
    name: "customers",
    kind: "read",
    weight: 4,
    run: (send, place) =>
      send(api.ContactsDocument, {
        at: at(place),
        side: "sales",
        first: 25,
        search: pick([null, "0012", "Stores"]),
      }),
  },
  {
    name: "one customer",
    kind: "read",
    weight: 3,
    run: (send, place) =>
      send(api.ContactDocument, { at: at(place), id: pick(place.customerIds) }),
  },
  {
    name: "items",
    kind: "read",
    weight: 3,
    run: (send, place) =>
      send(api.ItemsDocument, { at: at(place), on: TODAY, first: 25 }),
  },
  {
    name: "receipts",
    kind: "read",
    weight: 3,
    run: (send, place) =>
      send(api.PaymentsDocument, { at: at(place), kind: "received", first: 25 }),
  },
  {
    name: "home, money ahead",
    kind: "read",
    weight: 5,
    run: (send, place) => send(api.MoneyAheadDocument, { at: at(place) }),
  },
  {
    name: "waiting approvals",
    kind: "read",
    weight: 5,
    run: (send, place) => send(api.ApprovalsWaitingDocument, { at: at(place) }),
  },
  {
    name: "issue an invoice",
    kind: "post",
    weight: 4,
    run: async (send, place) => {
      const line = () => ({
        itemId: pick(place.itemIds),
        accountId: null,
        description: "",
        hsn: "",
        quantity: 2000,
        rate: 50_000,
        discount: 0,
        gstRate: 0,
      })
      const { saveDocument: id } = await send(api.SaveDocumentDocument, {
        at: at(place),
        kind: "invoice",
        id: null,
        values: {
          branchId: place.branchId,
          contactId: pick(place.customerIds),
          date: TODAY,
          dueDate: TODAY,
          placeOfSupply: "33",
          reference: "",
          reverseCharge: false,
          notes: "",
          lines: [line(), line()],
        },
      })
      return send(api.SubmitDocumentDocument, { at: at(place), id })
    },
  },
  {
    name: "record a receipt",
    kind: "post",
    weight: 3,
    run: (send, place) =>
      send(api.RecordPaymentDocument, {
        at: at(place),
        kind: "received",
        values: {
          branchId: place.branchId,
          contactId: pick(place.customerIds),
          date: TODAY,
          amount: 100_000,
          accountId: place.bankId,
          reference: "",
          settles: [],
        },
      }),
  },
  report("profitAndLoss", addDays(TODAY, -365)),
  report("balanceSheet"),
  report("cashFlow"),
  report("dayBook"),
  report("generalLedger", addDays(TODAY, -365)),
  report("receivablesAgeing"),
  report("salesByCustomer", addDays(TODAY, -365)),
  report("salesByItem", addDays(TODAY, -365)),
  report("stockSummary"),
]

type Result = { name: string; kind: Kind; took: number }
const results: Result[] = []
const problems: string[] = []

/** One person, who clicks until the time is over. Only the slowest part of a step counts. */
async function work(place: LoadPlace, index: number, until: number) {
  let slowest = 0
  const send: Send = async (document, variables) => {
    const { hash } = (document as unknown as { __meta__: { hash: string } }).__meta__
    const started = performance.now()
    const response = await fetch(`${APP}/api/graphql`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: APP,
        [REQUEST_HEADER]: "1",
        // Everybody has an address of their own, so the limit for each address does not stop us.
        "x-real-ip": `10.0.0.${index + 1}`,
        cookie: `keel-session=${place.tokens[index % place.tokens.length]}`,
      },
      body: JSON.stringify({
        variables,
        extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
      }),
    })
    const { data, errors } = (await response.json()) as {
      data: never
      errors?: { message: string }[]
    }
    slowest = Math.max(slowest, performance.now() - started)
    if (errors) throw new Error(errors[0].message)
    return data
  }
  const choices = STEPS.flatMap((step) => Array<Step>(step.weight * 4).fill(step))
  while (performance.now() < until) {
    const step = pick(choices)
    slowest = 0
    try {
      await step.run(send, place)
      results.push({ name: step.name, kind: step.kind, took: slowest })
    } catch (error) {
      problems.push(`${step.name}: ${(error as Error).message}`)
    }
    await rest(PAUSE * (0.5 + Math.random()))
  }
}

const at95 = (list: number[]) =>
  list.sort((one, other) => one - other)[
    Math.min(list.length - 1, Math.floor(list.length * 0.95))
  ]

function show(): boolean {
  const rows = STEPS.map(({ name, kind }) => {
    const took = results.filter((result) => result.name === name).map(({ took }) => took)
    if (took.length === 0) return { name, count: 0 }
    const slow = Math.round(at95(took))
    return {
      name,
      count: took.length,
      half: Math.round(took[Math.floor(took.length / 2)]),
      "95%": slow,
      slowest: Math.round(took[took.length - 1]),
      target: TARGETS[kind],
      ok: slow <= TARGETS[kind] ? "yes" : "NO",
    }
  })
  console.table(rows)
  console.log(
    `${Math.round(results.length / seconds)} steps each second, ${problems.length} problems`
  )
  for (const problem of new Set(problems)) console.log(`  ${problem}`)
  return problems.length === 0 && rows.every((row) => row.ok !== "NO")
}

async function main() {
  const postgres = await startLocalPostgres(".local/postgres", POSTGRES_PORT)
  await createDatabase(postgres.port, DATABASE)
  await runMigrations(localUrl("owner", postgres.port, DATABASE))
  const place = await prepareData(postgres.port, DATABASE)

  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--port", String(PORT)],
    { stdio: ["ignore", "ignore", "inherit"] }
  )
  try {
    for (let tries = 0; ; tries++) {
      const isUp = await fetch(`${APP}/api/health`).then(
        ({ ok }) => ok,
        () => false
      )
      if (isUp) break
      if (tries > 60) throw new Error("The app did not start. Run `pnpm build` first.")
      await rest(500)
    }
    // Every step once, so that starting up is not measured.
    await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        work(place, index, performance.now() + 5_000)
      )
    )
    results.length = 0
    problems.length = 0
    console.log(`${people} people for ${seconds} seconds...`)
    const until = performance.now() + seconds * 1000
    await Promise.all(
      Array.from({ length: people }, (_, index) => work(place, index, until))
    )
  } finally {
    server.kill()
    await closeDatabases()
  }
  // PostgreSQL stays as it was, because the app may be using it.
  process.exit(show() ? 0 : 1)
}

process.env.APP_URL = APP
process.env.DATABASE_URL = localUrl("app", POSTGRES_PORT, DATABASE)
process.env.DATABASE_AUTH_URL = localUrl("auth", POSTGRES_PORT, DATABASE)
process.env.TRUST_PROXY = "true"
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
