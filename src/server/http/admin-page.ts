import "server-only"
import { notFound, redirect } from "next/navigation"
import { isPlatformAdmin } from "../modules/requests/requests.service"
import { requireSession } from "./session"

/** For the admin pages. Nobody else learns that they exist, and the API checks all of it again. */
export async function requireAdminPage() {
  const session = await requireSession()
  if (!(await isPlatformAdmin(session.userId))) notFound()
  if (!session.mfaAt) redirect("/security?needed=1")
  return session
}
