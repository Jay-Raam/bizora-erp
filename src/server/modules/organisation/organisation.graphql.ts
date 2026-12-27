import "server-only"
import { z } from "zod"
import {
  branchSchema,
  hiddenMenusSchema,
  newOrganisationSchema,
  organisationDetailsSchema,
} from "@/shared/organisation/organisation.schema"
import { profileSchema } from "@/shared/organisation/profile.schema"
import { prefixesSchema } from "@/shared/onboarding/setup.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside, signedIn } from "../../graphql/context"
import type { Branch } from "../access/access"
import * as service from "./organisation.service"
import { saveProfile } from "./profile.service"

const MfaPolicy = builder.enumType("MfaPolicy", {
  values: ["everyone", "sensitive", "optional"] as const,
})

const BranchType = builder.objectRef<Branch>("Branch").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    slug: t.exposeString("slug"),
    name: t.exposeString("name"),
    code: t.exposeString("code"),
    headOffice: t.exposeBoolean("headOffice"),
    stateCode: t.exposeString("stateCode"),
    gstin: t.exposeString("gstin", { nullable: true }),
    address: t.exposeString("address"),
    phone: t.exposeString("phone"),
    contact: t.exposeString("contact"),
    closed: t.boolean({ resolve: (branch) => branch.closedAt !== null }),
    invoicePrefix: t.exposeString("invoicePrefix"),
    poPrefix: t.exposeString("poPrefix"),
    billPrefix: t.exposeString("billPrefix"),
  }),
})

type OrganisationShape = {
  name: string
  trade: string
  mfaPolicy: service.MfaPolicy
  closedThrough: string | null
  branches: Branch[]
}

const OrganisationType = builder.objectRef<OrganisationShape>("Organisation").implement({
  fields: (t) => ({
    name: t.exposeString("name"),
    trade: t.exposeString("trade"),
    mfaPolicy: t.expose("mfaPolicy", { type: MfaPolicy }),
    closedThrough: t.expose("closedThrough", { type: "Day", nullable: true }),
    branches: t.expose("branches", { type: [BranchType] }),
  }),
})

const InviteForMe = builder
  .objectRef<{
    id: string
    organisation: string
    role: string
    branch: string | null
    invited_by: string
  }>("InviteForMe")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      organisation: t.exposeString("organisation"),
      role: t.exposeString("role"),
      branch: t.exposeString("branch", {
        nullable: true,
        description: "Empty for every branch.",
      }),
      invitedBy: t.exposeString("invited_by"),
    }),
  })

const BranchInput = builder.inputType("BranchInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    code: t.string({ required: true }),
    stateCode: t.string({ required: true }),
    gstin: t.string({ required: true }),
    address: t.string({ required: true, defaultValue: "" }),
    phone: t.string({ required: true, defaultValue: "" }),
    contact: t.string({ required: true, defaultValue: "" }),
  }),
})

const NewOrganisationInput = builder.inputType("NewOrganisationInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    trade: t.string({ required: true }),
    profile: t.field({ type: "ProfileDocument" }),
  }),
})

const OrganisationInput = builder.inputType("OrganisationInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    trade: t.string({ required: true }),
  }),
})

builder.queryFields((t) => ({
  myInvites: t.field({
    type: [InviteForMe],
    extensions: allow("signed-in"),
    resolve: (_, _args, context) => service.listMyInvites(signedIn(context)),
  }),
  organisation: t.field({
    type: OrganisationType,
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => {
      const { access } = inside(context)
      return { ...access.organisation, branches: access.branches }
    },
  }),
}))

builder.mutationFields((t) => ({
  createOrganisation: t.string({
    description: "Returns the address of the new organisation.",
    extensions: allow("signed-in"),
    args: {
      organisation: t.arg({ type: NewOrganisationInput, required: true }),
      branch: t.arg({ type: BranchInput, required: true }),
    },
    resolve: async (_, values, context) => {
      const session = signedIn(context)
      await service.checkMayCreate(session)
      return service.createOrganisation(
        session,
        context.client,
        check(newOrganisationSchema, values)
      )
    },
  }),
  acceptInvite: t.string({
    description: "Returns the address of the organisation joined.",
    extensions: allow("signed-in"),
    args: { id: t.arg.id({ required: true }) },
    resolve: (_, { id }, context) =>
      service.acceptInvite(signedIn(context), context.client, check(z.uuid(), id)),
  }),
  updateOrganisation: t.boolean({
    extensions: allow("organisation.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: OrganisationInput, required: true }),
      mfaPolicy: t.arg({ type: MfaPolicy, required: true }),
      profile: t.arg({ type: "ProfileDocument" }),
    },
    resolve: async (_, { values, mfaPolicy, profile }, context) => {
      const details = check(organisationDetailsSchema, values)
      const checked = profile ? check(profileSchema, profile) : null
      await service.updateOrganisation(inside(context), { ...details, mfaPolicy })
      if (checked) await saveProfile(inside(context), checked)
      return true
    },
  }),
  addBranch: t.string({
    description: "Returns the address of the new branch.",
    extensions: allow("branch.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: BranchInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      service.addBranch(inside(context), check(branchSchema, values)),
  }),
  updateBranch: t.boolean({
    extensions: allow("branch.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: BranchInput, required: true }),
    },
    resolve: async (_, { id, values }, context) => {
      await service.updateBranch(
        inside(context),
        check(z.uuid(), id),
        check(branchSchema, values)
      )
      return true
    },
  }),
  setBranchPrefixes: t.boolean({
    description: "How invoice, order and bill numbers of a branch begin.",
    extensions: allow("branch.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      invoice: t.arg.string({ required: true }),
      po: t.arg.string({ required: true }),
      bill: t.arg.string({ required: true }),
    },
    resolve: async (_, { id, invoice, po, bill }, context) => {
      await service.setBranchPrefixes(
        inside(context),
        check(z.uuid(), id),
        check(prefixesSchema, { invoice, po, bill })
      )
      return true
    },
  }),
  setBranchMenus: t.boolean({
    description: "Which pages are left out of the menu in this branch.",
    extensions: allow("branch.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      hidden: t.arg.stringList({ required: true }),
    },
    resolve: async (_, { id, hidden }, context) => {
      await service.setBranchMenus(
        inside(context),
        check(z.uuid(), id),
        check(hiddenMenusSchema, hidden)
      )
      return true
    },
  }),
  setBranchClosed: t.boolean({
    extensions: allow("branch.delete", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      closed: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { id, closed }, context) => {
      await service.setBranchClosed(inside(context), check(z.uuid(), id), closed)
      return true
    },
  }),
}))
