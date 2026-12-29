import "server-only"
import { z } from "zod"
import {
  companySchema,
  rejectionSchema,
  remarkSchema,
  REQUEST_STATUSES,
} from "@/shared/onboarding/company.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, CompanyInput } from "../../graphql/builder"
import { signedIn } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./requests.service"

const StatusEnum = builder.enumType("RequestStatus", { values: REQUEST_STATUSES })

type Row = Awaited<ReturnType<typeof service.listRequests>>["rows"][number]
const RequestRow = builder.objectRef<Row>("OrganisationRequestRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    status: t.expose("status", { type: StatusEnum }),
    company: t.exposeString("company"),
    contactName: t.exposeString("contactName"),
    email: t.exposeString("email"),
    city: t.string({ resolve: (row) => row.details.city }),
    stateCode: t.string({ resolve: (row) => row.details.stateCode }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
  }),
})
const RequestPage = definePage("OrganisationRequestPage", RequestRow)
const RequestSort = defineSort("OrganisationRequest", ["createdAt", "company", "email"])

type Earlier = Awaited<ReturnType<typeof service.getRequest>>["earlier"][number]
const EarlierRequest = builder
  .objectRef<Earlier>("EarlierOrganisationRequest")
  .implement({
    fields: (t) => ({
      status: t.expose("status", { type: StatusEnum }),
      reason: t.exposeString("reason"),
      createdAt: t.expose("createdAt", { type: "DateTime" }),
      decidedAt: t.expose("decidedAt", { type: "DateTime", nullable: true }),
    }),
  })

type Full = Awaited<ReturnType<typeof service.getRequest>>
const RequestDetail = builder.objectRef<Full>("OrganisationRequest").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    status: t.expose("status", { type: StatusEnum }),
    company: t.exposeString("company"),
    contactName: t.exposeString("contactName"),
    email: t.exposeString("email"),
    line1: t.string({ resolve: (request) => request.details.line1 }),
    city: t.string({ resolve: (request) => request.details.city }),
    stateCode: t.string({ resolve: (request) => request.details.stateCode }),
    pin: t.string({ resolve: (request) => request.details.pin }),
    gstin: t.string({ resolve: (request) => request.details.gstin }),
    size: t.string({ resolve: (request) => request.details.size }),
    profit: t.expose("profit", { type: "Paise", nullable: true }),
    reason: t.exposeString("reason"),
    gstinInUse: t.exposeBoolean("gstinInUse"),
    locked: t.exposeBoolean("locked", {
      nullable: true,
      description: "Empty until the organisation finished its setup.",
    }),
    decidedByName: t.exposeString("decidedByName", { nullable: true }),
    decidedAt: t.expose("decidedAt", { type: "DateTime", nullable: true }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    earlier: t.expose("earlier", {
      type: [EarlierRequest],
      description: "What the same person asked for before, the newest first.",
    }),
  }),
})

type Mine = NonNullable<Awaited<ReturnType<typeof service.myRequest>>>
const MyRegistration = builder.objectRef<Mine>("MyRegistration").implement({
  fields: (t) => ({
    status: t.expose("status", { type: StatusEnum }),
    company: t.exposeString("company"),
    reason: t.exposeString("reason"),
  }),
})

builder.queryFields((t) => ({
  myRegistration: t.field({
    type: MyRegistration,
    nullable: true,
    extensions: allow("signed-in"),
    resolve: (_, _args, context) => service.myRequest(signedIn(context).userId),
  }),
  organisationRequests: t.field({
    type: RequestPage,
    extensions: allow("platform"),
    args: {
      status: t.arg({ type: StatusEnum }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: RequestSort }),
    },
    resolve: (_, args, context) => service.listRequests(signedIn(context), args),
  }),
  organisationRequest: t.field({
    type: RequestDetail,
    extensions: allow("platform"),
    args: { id: t.arg.id({ required: true }) },
    resolve: (_, { id }, context) =>
      service.getRequest(signedIn(context), check(z.uuid(), id)),
  }),
}))

builder.mutationFields((t) => ({
  requestOrganisation: t.boolean({
    description:
      "For somebody who is signed in and has no organisation of their own yet.",
    extensions: allow("signed-in"),
    args: { company: t.arg({ type: CompanyInput, required: true }) },
    resolve: async (_, { company }, context) => {
      await service.submitRequest(signedIn(context).userId, check(companySchema, company))
      return true
    },
  }),
  approveOrganisationRequest: t.boolean({
    extensions: allow("platform", { proof: true }),
    args: {
      id: t.arg.id({ required: true }),
      remark: t.arg.string({ required: true }),
    },
    resolve: async (_, { id, remark }, context) => {
      await service.approveRequest(
        signedIn(context),
        check(z.uuid(), id),
        check(remarkSchema, remark)
      )
      return true
    },
  }),
  setOrganisationLock: t.boolean({
    extensions: allow("platform", { proof: true }),
    args: {
      id: t.arg.id({ required: true }),
      locked: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { id, locked }, context) => {
      await service.setOrganisationLock(signedIn(context), check(z.uuid(), id), locked)
      return true
    },
  }),
  rejectOrganisationRequest: t.boolean({
    extensions: allow("platform"),
    args: {
      id: t.arg.id({ required: true }),
      reason: t.arg.string({ required: true }),
    },
    resolve: async (_, { id, reason }, context) => {
      await service.rejectRequest(
        signedIn(context),
        check(z.uuid(), id),
        check(rejectionSchema, reason)
      )
      return true
    },
  }),
}))
