import "server-only"
import pino from "pino"

type DatabaseError = Error & { query?: string; code?: string; constraint?: string }

/**
 * Database errors carry the values of the failed query, which can be personal data or a password
 * hash. Only what helps to find the mistake is logged: the query's text, the code and the rule.
 */
export function describeError(error: unknown): object {
  if (!(error instanceof Error))
    return { message: "Something that is not an error was thrown" }
  const cause = (error.cause ?? error) as DatabaseError
  const { query } = error as DatabaseError
  if (query === undefined && !/^[0-9A-Z]{5}$/.test(cause.code ?? "")) {
    return { type: error.name, message: error.message, stack: error.stack }
  }
  return {
    type: "DatabaseError",
    code: cause.code,
    constraint: cause.constraint,
    query: query?.replace(/\s+/g, " "),
    // The first line of a stack repeats the message, with the values in it.
    stack: error.stack
      ?.split("\n")
      .filter((line) => line.trimStart().startsWith("at "))
      .join("\n"),
  }
}

/** Never log request bodies, codes, tokens or email contents. */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  serializers: { err: describeError },
  redact: ["password", "code", "token", "secret", "*.password", "*.token", "*.secret"],
})
