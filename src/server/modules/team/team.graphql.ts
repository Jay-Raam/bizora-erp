import "server-only"
import { z } from "zod"
import { inviteSchema } from "@/shared/organisation/role.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./team.service"

type RoleHeld = { id: string; role: string; branch: string | null; everyBranch: boolean }
type Person = {
  id: string
  name: string
  email: string
  isOwner: boolean
  joinedAt: Date
  roles: RoleHeld[]
}

const RoleHeldType = builder.objectRef<RoleHeld>("RoleHeld").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    role: t.exposeString("role"),
    branch: t.exposeString("branch", {
      nullable: true,
      description: "Empty for every branch.",
    }),
  }),
})

const PersonType = builder.objectRef<Person>("Person").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    email: t.exposeString("email"),
    isOwner: t.exposeBoolean("isOwner"),
    joinedAt: t.expose("joinedAt", { type: "DateTime" }),
    roles: t.expose("roles", { type: [RoleHeldType] }),
  }),
})
const TeamPage = definePage("TeamPage", PersonType)
const TeamSort = defineSort("Team", ["name", "email"])

type OpenInvite = {
  id: string
  email: string
  role: string
  branch: string | null
  expiresAt: Date
}
const Invite = builder.objectRef<OpenInvite>("Invite").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    email: t.exposeString("email"),
    role: t.exposeString("role"),
    branch: t.exposeString("branch", {
      nullable: true,
      description: "Empty for every branch.",
    }),
    expiresAt: t.expose("expiresAt", { type: "DateTime" }),
  }),
})

builder.queryFields((t) => ({
  team: t.field({
    type: TeamPage,
    extensions: allow("team.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: TeamSort }),
    },
    resolve: (_, args, context) => service.listTeam(inside(context), args),
  }),
  openInvites: t.field({
    type: [Invite],
    extensions: allow("team.add"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.listOpenInvites(inside(context)),
  }),
}))

builder.mutationFields((t) => ({
  invitePerson: t.boolean({
    extensions: allow("team.add", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      email: t.arg.string({ required: true }),
      roleId: t.arg.id({ required: true }),
      branchId: t.arg.id({ description: "Leave out for every branch." }),
    },
    resolve: async (_, { email, roleId, branchId }, context) => {
      const values = check(inviteSchema, { email, roleId, branchId: branchId ?? null })
      await service.invitePerson(inside(context), values)
      return true
    },
  }),
  cancelInvite: t.boolean({
    extensions: allow("team.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await service.cancelInvite(inside(context), check(z.uuid(), id))
      return true
    },
  }),
  giveRole: t.boolean({
    extensions: allow("team.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      userId: t.arg.id({ required: true }),
      roleId: t.arg.id({ required: true }),
      branchId: t.arg.id({ description: "Leave out for every branch." }),
    },
    resolve: async (_, args, context) => {
      await service.giveRole(inside(context), {
        userId: check(z.uuid(), args.userId),
        roleId: check(z.uuid("Choose a role."), args.roleId),
        branchId: args.branchId ? check(z.uuid(), args.branchId) : null,
      })
      return true
    },
  }),
  takeRole: t.boolean({
    extensions: allow("team.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await service.takeRole(inside(context), check(z.uuid(), id))
      return true
    },
  }),
  removePerson: t.boolean({
    extensions: allow("team.delete", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      userId: t.arg.id({ required: true }),
    },
    resolve: async (_, { userId }, context) => {
      await service.removePerson(inside(context), check(z.uuid(), userId))
      return true
    },
  }),
}))
