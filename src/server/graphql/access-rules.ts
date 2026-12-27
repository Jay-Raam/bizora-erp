import "server-only"
import type { GraphQLObjectType, GraphQLSchema } from "graphql"
import { AppError } from "../errors"
import { inWorkspace, type Needed, type Place } from "../modules/access/workspace"
import { requirePlatformAdmin } from "../modules/requests/requests.service"
import { provedRecently } from "../security/sessions"
import type { ApiContext } from "./context"
import { takingTurns } from "./turns"

/**
 * anyone      no session needed, such as signing in
 * signed-in   about the person themselves
 * member      anyone in the organisation
 * platform    the admin of the whole service, who approves new companies
 * permission  the person has this right, or one of these, in the place given by `at`
 */
export type AccessRule = "anyone" | "signed-in" | "platform" | Needed

type Rule = { access: AccessRule; proof: boolean; heavy: boolean }

/** Goes on every query and mutation. `proof` asks for the password or app again if it was a while ago.
 * `heavy` is for work that keeps the database busy. Only a few of those run at the same time. */
export function allow(
  access: AccessRule,
  options: { proof?: boolean; heavy?: boolean } = {}
) {
  return {
    rule: {
      access,
      proof: options.proof ?? false,
      heavy: options.heavy ?? false,
    } satisfies Rule,
  }
}

export function readRule(extensions: unknown): Rule | undefined {
  return (extensions as { rule?: Rule } | undefined)?.rule
}

/** Puts every operation behind its rule. An operation without a rule stops the app from starting. */
export function guardSchema(schema: GraphQLSchema): GraphQLSchema {
  const roots = [
    schema.getQueryType(),
    schema.getMutationType(),
    schema.getSubscriptionType(),
  ]
  for (const root of roots) if (root) guardRoot(root)
  return schema
}

function guardRoot(root: GraphQLObjectType) {
  for (const field of Object.values(root.getFields())) {
    const rule = readRule(field.extensions)
    const resolve = field.resolve
    if (!rule || !resolve)
      throw new Error(`${root.name}.${field.name} has no access rule`)

    field.resolve = async (parent, args, context: ApiContext, info) => {
      if (rule.access === "anyone") return resolve(parent, args, context, info)

      const { session, client } = context
      if (!session)
        throw new AppError("NOT_SIGNED_IN", "Your session has ended. Sign in again.")
      if (rule.proof && !provedRecently(session)) {
        throw new AppError("PROOF_REQUIRED", "Confirm that it is you first.")
      }
      if (rule.access === "signed-in") return resolve(parent, args, context, info)
      if (rule.access === "platform") {
        await requirePlatformAdmin(session)
        return resolve(parent, args, context, info)
      }

      const work = () =>
        inWorkspace(
          session,
          client,
          args.at as Place,
          rule.access as Needed,
          async (workspace) => resolve(parent, args, { ...context, workspace }, info)
        )
      // Before the database is asked for anything, so that waiting holds nothing.
      return rule.heavy ? takingTurns(work) : work()
    }
  }
}
