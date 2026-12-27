import "server-only"
import { z } from "zod"
import {
  fieldKeysSchema,
  fieldValuesSchema,
  type FieldValue,
} from "@/shared/people/extra-fields"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./extra.service"

export const EmployeeFieldValue = builder
  .objectRef<FieldValue>("EmployeeFieldValue")
  .implement({
    fields: (t) => ({ key: t.exposeString("key"), value: t.exposeString("value") }),
  })

const FieldValueInput = builder.inputType("EmployeeFieldValueInput", {
  fields: (t) => ({
    key: t.string({ required: true }),
    value: t.string({ required: true }),
  }),
})

builder.mutationFields((t) => ({
  setEmployeeFields: t.boolean({
    description: "Which of the optional details are asked for about employees.",
    extensions: allow("organisation.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      keys: t.arg.stringList({ required: true }),
    },
    resolve: async (_, { keys }, context) => {
      await service.setEmployeeFields(inside(context), check(fieldKeysSchema, keys))
      return true
    },
  }),
  saveEmployeeExtra: t.boolean({
    extensions: allow("employee.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: [FieldValueInput], required: true }),
    },
    resolve: async (_, { id, values }, context) => {
      await service.saveExtra(
        inside(context),
        check(z.uuid(), id),
        check(fieldValuesSchema, values)
      )
      return true
    },
  }),
}))
