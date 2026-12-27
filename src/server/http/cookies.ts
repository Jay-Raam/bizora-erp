import "server-only"
import { getConfig } from "../config"
import { SESSION_MAX } from "../security/sessions"

const STEP_SECONDS = 10 * 60

/** The signed-in session. */
export const SESSION_COOKIE = "session"
/** Links a code or the next sign-in step to the browser that started it. */
export const STEP_COOKIE = "step"

type CookieName = typeof SESSION_COOKIE | typeof STEP_COOKIE

const LIFETIMES: Record<CookieName, number> = {
  [SESSION_COOKIE]: SESSION_MAX / 1000,
  [STEP_COOKIE]: STEP_SECONDS,
}

/** Browsers accept a __Host- cookie only over https, for this exact host. */
export function cookieName(name: CookieName): string {
  return getConfig().APP_URL.startsWith("https://")
    ? `__Host-keel-${name}`
    : `keel-${name}`
}

/** Reads the request's cookies and collects the ones to send back. */
export class CookieJar {
  readonly changes: string[] = []
  private readonly values = new Map<string, string>()

  constructor(header: string | null) {
    for (const part of header?.split(";") ?? []) {
      const split = part.indexOf("=")
      if (split > 0)
        this.values.set(part.slice(0, split).trim(), part.slice(split + 1).trim())
    }
  }

  get(name: CookieName): string | undefined {
    return this.values.get(cookieName(name))
  }

  set(name: CookieName, value: string) {
    this.write(name, value, LIFETIMES[name])
  }

  clear(name: CookieName) {
    this.write(name, "", 0)
  }

  private write(name: CookieName, value: string, maxAge: number) {
    this.values.set(cookieName(name), value)
    // JavaScript cannot read it, and other sites cannot make the browser send it with a request.
    const parts = [
      `${cookieName(name)}=${value}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${maxAge}`,
    ]
    if (getConfig().APP_URL.startsWith("https://")) parts.push("Secure")
    this.changes.push(parts.join("; "))
  }
}
