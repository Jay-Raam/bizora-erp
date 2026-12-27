import "server-only"
import { AppError } from "../errors"

/**
 * Heavy work takes turns, so that a few large reports cannot slow down everybody who is entering
 * invoices. Counted in each copy of the app.
 */
const AT_ONCE = 2
const MOST_WAITING = 30

let running = 0
const waiting: (() => void)[] = []

export async function takingTurns<Result>(work: () => Promise<Result>): Promise<Result> {
  if (running >= AT_ONCE) {
    if (waiting.length >= MOST_WAITING)
      throw new AppError(
        "UNAVAILABLE",
        "Many reports are being made right now. Try again in a moment."
      )
    // Whoever finishes hands over the place, so `running` stays the same.
    await new Promise<void>((resolve) => waiting.push(resolve))
  } else running++
  try {
    return await work()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}
