import "server-only"
import { REQUEST_HEADER } from "@/shared/app"
import { getConfig, isServerless } from "../config"
import { AppError, type ErrorCode } from "../errors"
import type { Client } from "../security/sessions"

export const MAX_BODY_BYTES = 200_000

export function readClient(headers: Headers): Client {
  return {
    // Anyone can send these headers, so they count only when our own proxy, or Vercel, sets them.
    ip: getConfig().TRUST_PROXY
      ? headers.get(isServerless() ? "x-forwarded-for" : "x-real-ip")
      : null,
    userAgent: headers.get("user-agent"),
  }
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  NOT_SIGNED_IN: 401,
  NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  TOO_MANY_REQUESTS: 429,
  UNAVAILABLE: 503,
}
export const statusOf = (error: unknown) =>
  error instanceof AppError ? (STATUS[error.code] ?? 400) : 500

/** Stops reading as soon as the body is too big, whatever its Content-Length says. */
export async function readBody(
  request: Request,
  most: number
): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > most) {
      await reader.cancel()
      throw new AppError("INVALID", "This request is too large.")
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

/** Refuses requests that another website made the browser send. */
export function checkSameSite(headers: Headers): void {
  const site = headers.get("sec-fetch-site")
  const sameSite =
    headers.get("origin") === new URL(getConfig().APP_URL).origin &&
    (site === null || site === "same-origin") &&
    // A browser never adds this header for another site without asking us first.
    headers.get(REQUEST_HEADER) === "1"
  if (!sameSite)
    throw new AppError("NOT_ALLOWED", "This request did not come from the app.")
}
