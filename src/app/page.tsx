import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { getSession } from "@/server/http/session"
import { LAST_PLACE_COOKIE, returnPath } from "@/shared/return-path"

/** Somebody signed in comes back to where they last worked. */
export default async function RootPage() {
  if (!(await getSession())) redirect("/login")
  const last = (await cookies()).get(LAST_PLACE_COOKIE)?.value
  redirect(returnPath(last) ?? "/organisations")
}
