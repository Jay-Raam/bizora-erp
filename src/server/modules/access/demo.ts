import "server-only"
import { AppError } from "../../errors"

/**
 * A demo login is shared by people who do not know each other. So it cannot be taken over, cannot
 * send emails to anybody and cannot put files into the app for the next visitor.
 */
export function refuseDemo({ demo }: { demo?: boolean }, what: string) {
  if (!demo) return
  throw new AppError("NOT_ALLOWED", `This is a shared demo login, so it cannot ${what}.`)
}
