import "server-only"
import { z } from "zod"
import { roleSchema } from "@/shared/organisation/role.schema"
import type { Permission } from "@/shared/permissions"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./roles.service"

type RoleShape = {
  id: string
  name: string
  description: string
  requiresMfa: boolean
  people: number
  startPage: string
  active: boolean
  permissions: Permission[]
}

const Role = builder.objectRef<RoleShape>("Role").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    description: t.exposeString("description"),
    requiresMfa: t.exposeBoolean("requiresMfa"),
    people: t.exposeInt("people"),
    startPage: t.exposeString("startPage", { description: "Empty for Home." }),
    active: t.exposeBoolean("active"),
    permissions: t.exposeStringList("permissions"),
  }),
})

const RolePerson = builder.objectRef<service.RolePerson>("RolePerson").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    email: t.exposeString("email"),
    branch: t.exposeString("branch", {
      nullable: true,
      description: "Empty for every branch.",
    }),
    since: t.expose("since", { type: "DateTime" }),
  }),
})

const RoleInput = builder.inputType("RoleInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    description: t.string({ required: true }),
    requiresMfa: t.boolean({ required: true }),
    startPage: t.string({ required: true }),
    permissions: t.stringList({ required: true }),
  }),
})

const RolePage = definePage("RolePage", Role)
const RoleSort = defineSort("Role", ["name"])

builder.queryFields((t) => ({
  rolePage: t.field({
    type: RolePage,
    extensions: allow("role.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: RoleSort }),
    },
    resolve: (_, args, context) => service.listRolePage(inside(context), args),
  }),
  roles: t.field({
    type: [Role],
    extensions: allow(["role.view", "team.add", "team.edit", "approvalRule.view"]),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.listRoles(inside(context)),
  }),
  rolePeople: t.field({
    type: [RolePerson],
    extensions: allow("role.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, { id }, context) =>
      service.listRolePeople(inside(context), check(z.uuid(), id)),
  }),
}))

builder.mutationFields((t) => ({
  saveRole: t.id({
    description: "Leave the id out to create a role.",
    extensions: allow(["role.add", "role.edit"], { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: RoleInput, required: true }),
    },
    resolve: (_, { id, values }, context) =>
      service.saveRole(
        inside(context),
        id ? check(z.uuid(), id) : null,
        check(roleSchema, values)
      ),
  }),
  setRoleActive: t.boolean({
    description: "A role that is off gives nobody anything, until it is on again.",
    extensions: allow("role.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      active: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { id, active }, context) => {
      await service.setRoleActive(inside(context), check(z.uuid(), id), active)
      return true
    },
  }),
  deleteRole: t.boolean({
    extensions: allow("role.delete", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await service.deleteRole(inside(context), check(z.uuid(), id))
      return true
    },
  }),
}))
