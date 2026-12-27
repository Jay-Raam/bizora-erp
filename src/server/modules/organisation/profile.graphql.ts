import "server-only"
import { z } from "zod"
import {
  divisionTypesSchema,
  PLACE_KINDS,
  placeSchema,
  type OrganisationProfile,
} from "@/shared/organisation/profile.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./profile.service"

builder.scalarType("ProfileDocument", {
  description:
    "Address, tax numbers and people of an organisation, as in profile.schema.ts.",
  serialize: (value) => value,
  parseValue: (value) => value,
})

const PlaceKindEnum = builder.enumType("PlaceKind", { values: PLACE_KINDS })

const PlaceType = builder.objectRef<service.Place>("Place").implement({
  description: "A unit of a branch, or a work location.",
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: PlaceKindEnum }),
    name: t.exposeString("name"),
    branchId: t.exposeID("branchId", { nullable: true }),
    branch: t.exposeString("branch", { nullable: true }),
    division: t.exposeString("division"),
    phone: t.exposeString("phone"),
    email: t.exposeString("email"),
    address: t.field({ type: "ProfileDocument", resolve: (place) => place.address }),
    closed: t.boolean({ resolve: (place) => place.closedAt !== null }),
  }),
})

type Shape = {
  id: string
  canSwitch: boolean
  profile: OrganisationProfile
  divisionTypes: string[]
  employeeFields: string[]
  active: boolean
  locked: boolean
  employeeFieldsChosen: boolean
}
const Profile = builder.objectRef<Shape>("OrganisationProfile").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    profile: t.field({ type: "ProfileDocument", resolve: (shape) => shape.profile }),
    divisionTypes: t.exposeStringList("divisionTypes"),
    employeeFields: t.exposeStringList("employeeFields"),
    active: t.exposeBoolean("active"),
    locked: t.exposeBoolean("locked", {
      description: "Name, legal name, GSTIN, PAN and address were confirmed at setup.",
    }),
    employeeFieldsChosen: t.exposeBoolean("employeeFieldsChosen"),
    canSwitch: t.exposeBoolean("canSwitch", {
      description: "Only an owner can switch the organisation off and on.",
    }),
  }),
})

builder.queryFields((t) => ({
  organisationProfile: t.field({
    type: Profile,
    extensions: allow("organisation.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => {
      const { organisation, isOwner } = inside(context).access
      return {
        id: organisation.id,
        canSwitch: isOwner,
        profile: service.profileOf(organisation),
        divisionTypes: organisation.divisionTypes,
        employeeFields: organisation.employeeFields,
        active: organisation.closedAt === null,
        locked: organisation.setupLockedAt !== null,
        employeeFieldsChosen: organisation.employeeFieldsChosenAt !== null,
      }
    },
  }),
  places: t.field({
    type: [PlaceType],
    description: "Whoever writes orders chooses where the goods go.",
    extensions: allow([
      "organisation.view",
      "branch.add",
      "branch.edit",
      "purchaseOrder.add",
      "purchaseOrder.edit",
      "employee.add",
      "employee.edit",
    ]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: PlaceKindEnum }),
      onlyOpen: t.arg.boolean(),
    },
    resolve: (_, args, context) => service.listPlaces(inside(context), args),
  }),
}))

builder.mutationFields((t) => ({
  saveDivisionTypes: t.boolean({
    extensions: allow("organisation.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      names: t.arg.stringList({ required: true }),
    },
    resolve: async (_, { names }, context) => {
      await service.saveDivisionTypes(inside(context), check(divisionTypesSchema, names))
      return true
    },
  }),
  setOrganisationActive: t.boolean({
    description: "Only for owners. While it is off, nobody else can go in.",
    extensions: allow("organisation.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      active: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { active }, context) => {
      await service.setOrganisationActive(inside(context), active)
      return true
    },
  }),
  savePlace: t.id({
    description: "Leave the id out to add a unit or a work location.",
    extensions: allow(["branch.add", "branch.edit"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: "ProfileDocument", required: true }),
    },
    resolve: (_, { id, values }, context) =>
      service.savePlace(
        inside(context),
        id ? check(z.uuid(), id) : null,
        check(placeSchema, values)
      ),
  }),
  setPlaceClosed: t.boolean({
    extensions: allow("branch.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      closed: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { id, closed }, context) => {
      await service.setPlaceClosed(inside(context), check(z.uuid(), id), closed)
      return true
    },
  }),
}))
