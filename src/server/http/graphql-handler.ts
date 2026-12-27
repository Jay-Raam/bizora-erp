import "server-only"
import type { ApiContext } from "../graphql/context"
import { maskError, yoga } from "../graphql/yoga"
import { limitRate } from "../security/rate-limit"
import { findSession } from "../security/sessions"
import { CookieJar, SESSION_COOKIE } from "./cookies"
import { checkSameSite, MAX_BODY_BYTES, readBody, readClient, statusOf } from "./request"

/** Every API request passes here: same site, size, rate, session, then the operation's own rule. */
export async function handleGraphql(request: Request): Promise<Response> {
  try {
    checkSameSite(request.headers)
    const body = await readBody(request, MAX_BODY_BYTES)
    const client = readClient(request.headers)
    const cookies = new CookieJar(request.headers.get("cookie"))
    if (client.ip) await limitRate("requestIp", client.ip)
    const token = cookies.get(SESSION_COOKIE)
    const session = token ? await findSession(token) : null
    await limitRate("requestUser", session?.userId ?? client.ip ?? "unknown")

    const context: ApiContext = { client, cookies, session }
    const result = await yoga.handleRequest(
      new Request(request.url, { method: "POST", headers: request.headers, body }),
      context
    )
    const response = new Response(result.body, {
      status: result.status,
      headers: result.headers,
    })
    response.headers.set("Cache-Control", "no-store")
    for (const cookie of cookies.changes) response.headers.append("Set-Cookie", cookie)
    return response
  } catch (error) {
    const masked = maskError(error)
    return Response.json(
      { errors: [masked.toJSON()] },
      { status: statusOf(error), headers: { "Cache-Control": "no-store" } }
    )
  }
}
