import "server-only"
import { AppError } from "../errors"
import { maskError } from "../graphql/yoga"
import { limitRate, type LimitName } from "../security/rate-limit"
import { findSession, type Session } from "../security/sessions"
import { CookieJar, SESSION_COOKIE } from "./cookies"
import { checkSameSite, readBody, readClient, statusOf } from "./request"

/** Files do not fit into GraphQL. They pass the same checks: site, session, rate, right. */

/** Room for the other fields and the separators of the form. */
const FORM_EXTRA = 20_000

export async function readUpload(
  request: Request,
  most: number
): Promise<{ session: Session; fields: Record<string, FormDataEntryValue> }> {
  checkSameSite(request.headers)
  // Before reading anything large, so that only people who signed in can send it.
  const session = await requireSession(request)
  const body = await readBody(request, most + FORM_EXTRA).catch((error) => {
    if (!(error instanceof AppError)) throw error
    throw new AppError(
      "INVALID",
      `A file can have ${most / 1_000_000} MB at most.`,
      "file"
    )
  })
  const type = request.headers.get("content-type") ?? ""
  const form = await new Response(body, { headers: { "content-type": type } })
    .formData()
    .catch(() => {
      throw new AppError("INVALID", "This form cannot be read.")
    })
  return { session, fields: Object.fromEntries(form.entries()) }
}

/** A link on another website must not open a file here. */
export function refuseOtherSites(request: Request) {
  const site = request.headers.get("sec-fetch-site")
  if (site !== null && site !== "same-origin" && site !== "none")
    throw new AppError("NOT_ALLOWED", "Open this file from inside the app.")
}

export async function requireSession(
  request: Request,
  limit: LimitName = "fileUser"
): Promise<Session> {
  const { ip } = readClient(request.headers)
  if (ip) await limitRate("requestIp", ip)
  const token = new CookieJar(request.headers.get("cookie")).get(SESSION_COOKIE)
  const session = token ? await findSession(token) : null
  if (!session)
    throw new AppError("NOT_SIGNED_IN", "Your session has ended. Sign in again.")
  await limitRate(limit, session.userId)
  return session
}

export function readJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new AppError("INVALID", "This request cannot be read.")
  }
}

/** What every file is sent with, so that a browser can never run it as a page of the app. */
export const FILE_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
}
export const saveAs = (name: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(name)}`

/** Says what went wrong in the same shape as the API. Nothing is kept, unless the answer says so. */
export async function answering(work: () => Promise<Response>): Promise<Response> {
  let response: Response
  try {
    response = await work()
  } catch (error) {
    response = Response.json(
      { errors: [maskError(error).toJSON()] },
      { status: statusOf(error) }
    )
  }
  if (!response.headers.has("Cache-Control"))
    response.headers.set("Cache-Control", "no-store")
  return response
}
