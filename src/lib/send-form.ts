import { useProof } from "@/stores/proof"
import { REQUEST_HEADER } from "@/shared/app"
import { ApiError } from "./api"
import { openFresh } from "./open-fresh"

type Problem = { message: string; extensions?: { code?: string; field?: string } }

/** Sends a request that does not fit into GraphQL, such as a file, and explains what went wrong. */
export async function sendRequest(
  address: string,
  body: () => FormData | string
): Promise<Response> {
  const response = await tryOnce(address, body())
  if (response.ok) return response
  const error = await problemOf(response)
  if (error.code === "PROOF_REQUIRED" && (await useProof.getState().ask())) {
    const second = await tryOnce(address, body())
    if (second.ok) return second
    throw await problemOf(second)
  }
  if (error.code === "MFA_REQUIRED") openFresh("/security?needed=1")
  if (error.code === "NOT_SIGNED_IN") openFresh("/login")
  throw error
}

async function tryOnce(address: string, body: FormData | string) {
  try {
    return await fetch(address, {
      method: "POST",
      headers: {
        [REQUEST_HEADER]: "1",
        ...(typeof body === "string" && { "Content-Type": "application/json" }),
      },
      body,
    })
  } catch {
    throw new ApiError(
      "Cannot reach the server. Check your internet connection and try again.",
      "OFFLINE"
    )
  }
}

async function problemOf(response: Response): Promise<ApiError> {
  const reply = (await response.json().catch(() => ({}))) as { errors?: Problem[] }
  const [error] = reply.errors ?? []
  return new ApiError(
    error?.message ?? "Something went wrong on our side. Please try again.",
    error?.extensions?.code ?? "UNAVAILABLE",
    error?.extensions?.field
  )
}

export function toForm(values: Record<string, string | Blob>): FormData {
  const form = new FormData()
  for (const [name, value] of Object.entries(values)) form.set(name, value)
  return form
}
