export type ErrorCode =
  | "NOT_SIGNED_IN"
  | "NOT_ALLOWED"
  | "NOT_FOUND"
  | "INVALID"
  | "CONFLICT"
  | "TOO_MANY_REQUESTS"
  | "MFA_REQUIRED"
  | "PROOF_REQUIRED"
  | "UNAVAILABLE"

/** A problem the user can understand. Anything else reaches them only as "Something went wrong". */
export class AppError extends Error {
  readonly code: ErrorCode
  /** The form field to show the message on, if there is one. */
  readonly field?: string

  constructor(code: ErrorCode, message: string, field?: string) {
    super(message)
    this.name = "AppError"
    this.code = code
    this.field = field
  }
}

export const notFound = (what: string) =>
  new AppError("NOT_FOUND", `${what} was not found, or you do not have access to it.`)

export const notAllowed = () =>
  new AppError(
    "NOT_ALLOWED",
    "Your role does not allow this here. Ask an admin if you need it."
  )

/** The code PostgreSQL gave a failed query, whether or not Drizzle wrapped the error. */
export function databaseCode(error: unknown): string | undefined {
  const cause = error instanceof Error && error.cause ? error.cause : error
  return (cause as { code?: string } | null)?.code
}

/** PostgreSQL reports a broken unique rule with this code. */
export const isUniqueViolation = (error: unknown) => databaseCode(error) === "23505"
