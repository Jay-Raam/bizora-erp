import type { TypedDocumentNode } from "@graphql-typed-document-node/core"
import { useProof, type ProofBy } from "@/stores/proof"
import { REQUEST_HEADER } from "@/shared/app"
import { openFresh } from "./open-fresh"

/** A problem the API explained. The message is written for the user. */
export class ApiError extends Error {
  readonly code: string
  readonly field?: string

  constructor(message: string, code: string, field?: string) {
    super(message)
    this.name = "ApiError"
    this.code = code
    this.field = field
  }
}

type Reply<Result> = {
  data?: Result | null
  errors?: { message: string; extensions?: { code?: string; field?: string } }[]
}

/**
 * Runs one of the queries in src/graphql/operations. Only the query's fingerprint is sent,
 * because the server runs nothing but the queries it already knows.
 */
export async function callApi<Result, Variables>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables,
  { proveBy }: { proveBy?: ProofBy } = {}
): Promise<Result> {
  try {
    return await send(document, variables)
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    if (error.code === "PROOF_REQUIRED" && (await useProof.getState().ask(proveBy))) {
      return send(document, variables)
    }
    if (error.code === "MFA_REQUIRED") openFresh("/security?needed=1")
    if (error.code === "NOT_SIGNED_IN")
      openFresh(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
    throw error
  }
}

async function send<Result, Variables>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables
): Promise<Result> {
  const { hash } = (document as unknown as { __meta__: { hash: string } }).__meta__
  let reply: Reply<Result>
  try {
    const response = await fetch("/api/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json", [REQUEST_HEADER]: "1" },
      body: JSON.stringify({
        variables,
        extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
      }),
    })
    reply = (await response.json()) as Reply<Result>
  } catch {
    throw new ApiError(
      "Cannot reach the server. Check your internet connection and try again.",
      "OFFLINE"
    )
  }
  const [error] = reply.errors ?? []
  if (error)
    throw new ApiError(
      error.message,
      error.extensions?.code ?? "UNAVAILABLE",
      error.extensions?.field
    )
  if (!reply.data)
    throw new ApiError(
      "Something went wrong on our side. Please try again.",
      "UNAVAILABLE"
    )
  return reply.data
}

export function messageOf(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Something went wrong. Please try again."
}
