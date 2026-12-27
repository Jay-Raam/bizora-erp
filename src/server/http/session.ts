import "server-only"
import { cache } from "react"
import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { findSession, type Session } from "../security/sessions"
import { cookieName, SESSION_COOKIE } from "./cookies"
import { readClient } from "./request"

/** The session for a page. Asked once, however many parts of the page need it. */
export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(cookieName(SESSION_COOKIE))?.value
  return token ? findSession(token) : null
})

export async function requireSession(): Promise<Session> {
  return (await getSession()) ?? redirect("/login")
}

export const getClient = async () => readClient(await headers())
