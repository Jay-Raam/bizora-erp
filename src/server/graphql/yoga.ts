import "server-only"
import { useDisableIntrospection as disableIntrospection } from "@graphql-yoga/plugin-disable-introspection"
import { usePersistedOperations as registeredOperations } from "@graphql-yoga/plugin-persisted-operations"
import { GraphQLError } from "graphql"
import { createYoga, type Plugin } from "graphql-yoga"
import registeredQueries from "@/graphql/generated/persisted-documents.json"
import { AppError } from "../errors"
import { logger } from "../logger"
import type { ApiContext } from "./context"
import { queryLimits } from "./query-limits"
import { schema } from "./schema"

const isProduction = process.env.NODE_ENV === "production"

const limitQueries: Plugin = {
  onValidate: ({ addValidationRule }) => addValidationRule(queryLimits),
}

/** Known problems go to the user as they are. Anything else is logged and hidden. */
export function maskError(error: unknown): GraphQLError {
  const original = findCause(error)
  if (original instanceof AppError) {
    return new GraphQLError(original.message, {
      extensions: { code: original.code, field: original.field },
    })
  }
  // The query itself was wrong. This describes the request and nothing of ours.
  if (original instanceof Error && original.name === "GraphQLError") {
    return new GraphQLError(original.message, { extensions: { code: "INVALID" } })
  }
  logger.error({ err: original }, "An API operation failed")
  return new GraphQLError("Something went wrong on our side. Please try again.", {
    extensions: { code: "UNAVAILABLE" },
  })
}

/** GraphQL wraps the errors our code throws. */
function findCause(error: unknown): unknown {
  const wrapped = error as { originalError?: unknown } | null
  return wrapped?.originalError ?? error
}

export const yoga = createYoga<ApiContext>({
  schema,
  graphqlEndpoint: "/api/graphql",
  graphiql: false,
  landingPage: false,
  cors: false,
  batching: false,
  logging: false,
  maskedErrors: { maskError },
  plugins: [
    // In production only the queries written in this project can run.
    registeredOperations({
      getPersistedOperation: (hash) =>
        (registeredQueries as Record<string, string>)[hash] ?? null,
      allowArbitraryOperations: !isProduction,
    }),
    limitQueries,
    ...(isProduction ? [disableIntrospection()] : []),
  ],
})
