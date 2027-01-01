import { NextResponse, type NextRequest } from "next/server"
import { callSources, relayFiles, relayUrl } from "@/shared/relay"

const PRIVATE_PAGES = /^\/(o|organisations|security|admin)(\/|$)/
const SESSION_COOKIES = ["__Host-keel-session", "keel-session"]

/**
 * Sets the content security policy and sends signed-out people to the sign-in page.
 * This is not the security check: pages and the API check the session and rights themselves.
 */
export function proxy(request: NextRequest) {
  const signedOut = !SESSION_COOKIES.some((name) => request.cookies.has(name))
  if (signedOut && PRIVATE_PAGES.test(request.nextUrl.pathname)) {
    const login = new URL("/login", request.url)
    // Back to the page that was asked for, once signed in.
    login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search)
    return NextResponse.redirect(login)
  }

  const nonce = btoa(crypto.randomUUID())
  const policy = contentSecurityPolicy(nonce, request.nextUrl.protocol === "https:")
  const headers = new Headers(request.headers)
  headers.set("x-nonce", nonce)
  headers.set("Content-Security-Policy", policy)

  const response = NextResponse.next({ request: { headers } })
  response.headers.set("Content-Security-Policy", policy)
  return response
}

/** Only scripts carrying this page's own one-time nonce can run. */
function contentSecurityPolicy(nonce: string, https: boolean): string {
  const isDevelopment = process.env.NODE_ENV === "development"
  return [
    "default-src 'self'",
    // React needs eval for its error messages while developing, never in production.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    // Charts and menus position themselves with inline styles, which cannot run code.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    // Voice notes, opened on the device.
    "media-src 'self' blob:",
    // Shows notifications, see public/sw.js.
    "worker-src 'self'",
    `connect-src ${["'self'", relayUrl(), relayFiles(), ...callSources()].filter(Boolean).join(" ")}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ")
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico).*)"],
}
