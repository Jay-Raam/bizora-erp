import "server-only"
import type { CookieJar } from "../http/cookies"
import type { Workspace } from "../modules/access/workspace"
import type { Client, Session } from "../security/sessions"

export type ApiContext = {
  client: Client
  cookies: CookieJar
  session: Session | null
  /** Filled by the guard, only for operations inside an organisation. */
  workspace?: Workspace
}

/** For operations whose access rule needs a signed-in person. */
export function signedIn(context: ApiContext): Session {
  if (!context.session)
    throw new Error("This operation's access rule must need a session")
  return context.session
}

/** For operations whose access rule is a permission. */
export function inside(context: ApiContext): Workspace {
  if (!context.workspace)
    throw new Error("This operation's access rule must be a permission")
  return context.workspace
}
