import "server-only"
import { z } from "zod"
import {
  leavingSchema,
  moveSchema,
  newEmployeeSchema,
  personSchema,
} from "@/shared/people/people.schema"
import { EMPLOYEE_STATUS, type EmployeeStatus } from "@/shared/people/status"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./employees.service"
import { EmployeeFieldValue } from "./extra.graphql"

const id = z.uuid()

const StatusEnum = builder.enumType("EmployeeStatus", {
  values: Object.keys(EMPLOYEE_STATUS) as EmployeeStatus[],
})
const ViewEnum = builder.enumType("EmployeeView", { values: service.EMPLOYEE_VIEWS })
const TaskKind = builder.enumType("EmployeeTaskKind", {
  values: ["joining", "leaving"] as const,
})

type RowShape = Awaited<ReturnType<typeof service.listEmployees>>["rows"][number]
const EmployeeRow = builder.objectRef<RowShape>("EmployeeRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    code: t.exposeString("code"),
    name: t.exposeString("name"),
    branch: t.exposeString("branch"),
    jobTitle: t.exposeString("jobTitle"),
    department: t.exposeString("department", { nullable: true }),
    joinedOn: t.expose("joinedOn", { type: "Day" }),
    status: t.expose("status", { type: StatusEnum }),
  }),
})
const EmployeePage = definePage("EmployeePage", EmployeeRow)
const EmployeeSort = defineSort("Employee", ["name", "code", "joinedOn"])

type ProfileShape = service.EmployeeProfile
const Posting = builder
  .objectRef<ProfileShape["postings"][number]>("EmployeePosting")
  .implement({
    fields: (t) => ({
      startsOn: t.expose("startsOn", { type: "Day" }),
      branchId: t.exposeID("branchId"),
      branch: t.exposeString("branch"),
      departmentId: t.exposeID("departmentId", { nullable: true }),
      department: t.exposeString("department", { nullable: true }),
      jobTitle: t.exposeString("jobTitle"),
    }),
  })
const Task = builder.objectRef<ProfileShape["tasks"][number]>("EmployeeTask").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: TaskKind }),
    title: t.exposeString("title"),
    done: t.boolean({ resolve: (task) => task.doneAt !== null }),
  }),
})
const PrivateDetails = builder
  .objectRef<NonNullable<ProfileShape["private"]>>("EmployeePrivate")
  .implement({
    description: "Only for HR and the person.",
    fields: (t) => ({
      address: t.exposeString("address"),
      birthDate: t.expose("birthDate", { type: "Day", nullable: true }),
      emergencyName: t.exposeString("emergencyName"),
      emergencyPhone: t.exposeString("emergencyPhone"),
      extra: t.expose("extra", {
        type: [EmployeeFieldValue],
        description: "The optional details this company asks for.",
      }),
    }),
  })

const EmployeeType = builder.objectRef<ProfileShape>("Employee").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    code: t.exposeString("code"),
    name: t.exposeString("name"),
    email: t.exposeString("email"),
    phone: t.exposeString("phone"),
    branchId: t.exposeID("branchId"),
    status: t.expose("status", { type: StatusEnum }),
    hasSignIn: t.exposeBoolean("hasSignIn"),
    joinedOn: t.expose("joinedOn", { type: "Day" }),
    probationUntil: t.expose("probationUntil", { type: "Day", nullable: true }),
    confirmedOn: t.expose("confirmedOn", { type: "Day", nullable: true }),
    resignedOn: t.expose("resignedOn", { type: "Day", nullable: true }),
    lastDay: t.expose("lastDay", { type: "Day", nullable: true }),
    manager: t.exposeString("manager", { nullable: true }),
    managerId: t.exposeID("managerId", { nullable: true }),
    shift: t.exposeString("shift", {
      description: "The working time that holds today.",
    }),
    postings: t.expose("postings", {
      type: [Posting],
      description: "The newest first.",
    }),
    tasks: t.expose("tasks", { type: [Task] }),
    private: t.expose("private", { type: PrivateDetails, nullable: true }),
  }),
})

const personFields = (
  t: Parameters<Parameters<typeof builder.inputType>[1]["fields"]>[0]
) => ({
  name: t.string({ required: true }),
  email: t.string({ required: true }),
  phone: t.string({ required: true }),
  address: t.string({ required: true }),
  birthDate: t.field({ type: "Day" }),
  emergencyName: t.string({ required: true }),
  emergencyPhone: t.string({ required: true }),
})
const postingFields = (
  t: Parameters<Parameters<typeof builder.inputType>[1]["fields"]>[0]
) => ({
  branchId: t.id({ required: true }),
  departmentId: t.id(),
  jobTitle: t.string({ required: true }),
  managerId: t.id(),
})
const PersonInput = builder.inputType("PersonInput", { fields: personFields })
const NewEmployeeInput = builder.inputType("NewEmployeeInput", {
  fields: (t) => ({
    ...personFields(t),
    ...postingFields(t),
    code: t.string({ required: true, description: "Empty for the next number." }),
    joinedOn: t.field({ type: "Day", required: true }),
    probationUntil: t.field({ type: "Day" }),
  }),
})
const MoveInput = builder.inputType("MoveInput", {
  fields: (t) => ({
    ...postingFields(t),
    startsOn: t.field({ type: "Day", required: true }),
  }),
})
const LeavingInput = builder.inputType("LeavingInput", {
  fields: (t) => ({
    resignedOn: t.field({ type: "Day", required: true }),
    lastDay: t.field({ type: "Day", required: true }),
  }),
})

/** GraphQL leaves out what was not sent. The schemas want to see that it is empty. */
const orNull = <Value>(value: Value | null | undefined) => value ?? null

builder.queryFields((t) => ({
  employees: t.field({
    type: EmployeePage,
    extensions: allow("employee.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      view: t.arg({ type: ViewEnum }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: EmployeeSort }),
    },
    resolve: (_, args, context) => service.listEmployees(inside(context), args),
  }),
  employee: t.field({
    type: EmployeeType,
    extensions: allow("employee.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      service.getEmployee(inside(context), check(id, args.id)),
  }),
  myRecord: t.field({
    type: EmployeeType,
    nullable: true,
    description: "The employee record of the person who is signed in.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      const workspace = inside(context)
      const me = await service.findMe(workspace)
      return me && service.describeEmployee(workspace, me, { showsPrivate: true })
    },
  }),
}))

builder.mutationFields((t) => ({
  addEmployee: t.id({
    extensions: allow("employee.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: NewEmployeeInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      service.addEmployee(
        inside(context),
        check(newEmployeeSchema, {
          ...values,
          birthDate: orNull(values.birthDate),
          departmentId: orNull(values.departmentId),
          managerId: orNull(values.managerId),
          probationUntil: orNull(values.probationUntil),
        })
      ),
  }),
  changePerson: t.boolean({
    extensions: allow("employee.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: PersonInput, required: true }),
    },
    resolve: async (_, { values, ...args }, context) => {
      await service.changePerson(
        inside(context),
        check(id, args.id),
        check(personSchema, { ...values, birthDate: orNull(values.birthDate) })
      )
      return true
    },
  }),
  moveEmployee: t.boolean({
    description: "Another branch, department, job or manager from a day on.",
    extensions: allow("employee.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: MoveInput, required: true }),
    },
    resolve: async (_, { values, ...args }, context) => {
      await service.moveEmployee(
        inside(context),
        check(id, args.id),
        check(moveSchema, {
          ...values,
          departmentId: orNull(values.departmentId),
          managerId: orNull(values.managerId),
        })
      )
      return true
    },
  }),
  confirmEmployee: t.boolean({
    extensions: allow("employee.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      on: t.arg({ type: "Day", required: true }),
    },
    resolve: async (_, { on, ...args }, context) => {
      await service.confirmEmployee(inside(context), check(id, args.id), on)
      return true
    },
  }),
  setLeaving: t.boolean({
    description: "Leave the values out when the person stays after all.",
    extensions: allow("employee.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: LeavingInput }),
    },
    resolve: async (_, { values, ...args }, context) => {
      await service.setLeaving(
        inside(context),
        check(id, args.id),
        values ? check(leavingSchema, values) : null
      )
      return true
    },
  }),
  setEmployeeTaskDone: t.boolean({
    extensions: allow("employee.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      done: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { done, ...args }, context) => {
      await service.setTaskDone(inside(context), check(id, args.id), done)
      return true
    },
  }),
}))
