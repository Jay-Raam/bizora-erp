import "server-only"
import { todayInIndia } from "@/shared/dates"
import { allow } from "../../graphql/access-rules"
import { builder, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { dueInWeek, moneyAhead, type MoneyWeek } from "./money-ahead.service"

const MoneyWeekType = builder.objectRef<MoneyWeek>("MoneyWeek").implement({
  fields: (t) => ({
    start: t.expose("start", { type: "Day" }),
    end: t.expose("end", { type: "Day" }),
    moneyIn: t.expose("moneyIn", { type: "Paise" }),
    moneyOut: t.expose("moneyOut", { type: "Paise" }),
    balance: t.expose("balance", { type: "Paise" }),
  }),
})

type MoneyAheadShape = Awaited<ReturnType<typeof moneyAhead>>

const LateMoney = builder
  .objectRef<MoneyAheadShape["lateInvoices"]>("LateMoney")
  .implement({
    fields: (t) => ({
      amount: t.expose("amount", { type: "Paise" }),
      count: t.exposeInt("count"),
    }),
  })
const DueSoon = builder
  .objectRef<Awaited<ReturnType<typeof dueInWeek>>[number]>("DueSoon")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      kind: t.exposeString("kind"),
      number: t.exposeString("number", { nullable: true }),
      contact: t.exposeString("contact"),
      dueDate: t.expose("dueDate", { type: "Day" }),
      open: t.expose("open", { type: "Paise" }),
    }),
  })

const MoneyAhead = builder.objectRef<MoneyAheadShape>("MoneyAhead").implement({
  fields: (t) => ({
    inBank: t.expose("inBank", { type: "Paise" }),
    weeks: t.expose("weeks", { type: [MoneyWeekType] }),
    toReceive: t.expose("toReceive", { type: "Paise" }),
    toPay: t.expose("toPay", { type: "Paise" }),
    lateInvoices: t.expose("lateInvoices", { type: LateMoney }),
    lateBills: t.expose("lateBills", { type: LateMoney }),
  }),
})

builder.queryFields((t) => ({
  moneyAhead: t.field({
    type: MoneyAhead,
    extensions: allow("moneyAhead.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => moneyAhead(inside(context), todayInIndia()),
  }),
  dueInWeek: t.field({
    type: [DueSoon],
    extensions: allow("moneyAhead.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      week: t.arg({ type: "Day", required: true }),
    },
    resolve: (_, { week }, context) => dueInWeek(inside(context), week, todayInIndia()),
  }),
}))
