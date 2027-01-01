import { readdirSync, readFileSync } from "node:fs"
import { getTableColumns } from "drizzle-orm"
import { buildSchema, isInputObjectType, type GraphQLField } from "graphql"
import { describe, expect, it } from "vitest"
import { sessions, users } from "@/server/db/schema"

/**
 * Bizora stays outside the SIM rule of India because nobody is known by a phone number, and outside
 * the rules for SMS and phone calls because it makes none. When a test here fails, read
 * docs/COMMUNICATION-RULES.md before changing it.
 */

const api = buildSchema(readFileSync("src/graphql/generated/schema.graphql", "utf8"))
const isPhone = (name: string) => /phone|mobile|msisdn|whatsapp|sms/i.test(name)

describe("signing in", () => {
  it("knows people by their email, never by a phone number", () => {
    for (const table of [users, sessions])
      expect(Object.keys(getTableColumns(table)).filter(isPhone)).toEqual([])
    expect(Object.keys(getTableColumns(users))).toContain("email")
  })

  it("takes a phone number only as a contact detail", () => {
    const withPhone = Object.values(api.getTypeMap())
      .filter(isInputObjectType)
      .filter((type) => Object.keys(type.getFields()).some(isPhone))
      .map((type) => type.name)
    expect(withPhone.toSorted()).toEqual([
      "BranchInput",
      "ContactInput",
      "NewEmployeeInput",
      "PersonInput",
    ])
    const fields: GraphQLField<unknown, unknown>[] = [
      ...Object.values(api.getQueryType()!.getFields()),
      ...Object.values(api.getMutationType()!.getFields()),
    ]
    const asking = fields.filter(({ args }) => args.some(({ name }) => isPhone(name)))
    expect(asking.map(({ name }) => name)).toEqual([])
  })
})

describe("sending", () => {
  const services =
    /twilio|msg91|plivo|vonage|nexmo|exotel|gupshup|textlocal|kaleyra|infobip|knowlarity|client-sns|livekit-server-sdk/i

  it("has no service for SMS or for calls to phone numbers", () => {
    const { dependencies, devDependencies } = JSON.parse(
      readFileSync("package.json", "utf8")
    ) as Record<string, Record<string, string>>
    const packages = Object.keys({ ...dependencies, ...devDependencies })
    expect(packages.filter((name) => services.test(name))).toEqual([])
    const files = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes("generated"))
      .map((file) => `src/${file}`)
    expect(files.length).toBeGreaterThan(100)
    // The last two are the parts of LiveKit that reach the telephone network.
    const reaching = new RegExp(`${services.source}|CreateSIP|twirp/livekit\\.SIP`, "i")
    expect(files.filter((file) => reaching.test(readFileSync(file, "utf8")))).toEqual([])
  })
})
