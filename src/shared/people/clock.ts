import { z } from "zod"
import type { IsoDate } from "../dates"

/** Times of day are whole minutes after midnight in India, which has no summer time. */
export type Minutes = number

const MINUTE = 60_000
const INDIA = "+05:30"

/** "09:30" becomes 570. */
export function parseClock(text: string): Minutes | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim())
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

/** 570 becomes "09:30", for a time box. */
export const toClock = (minutes: Minutes): string =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`

/** 570 becomes "9:30 am". */
export function formatClock(minutes: Minutes): string {
  const hours = Math.floor(minutes / 60) % 24
  return `${hours % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hours < 12 ? "am" : "pm"}`
}

/** 465 becomes "7 h 45 min". */
export function formatLength(minutes: Minutes): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/** The moment of a time on a day. More than 1440 minutes reaches into the next day. */
export const momentOf = (date: IsoDate, minutes: Minutes): Date =>
  new Date(Date.parse(`${date}T00:00:00${INDIA}`) + minutes * MINUTE)

/** The time of day in India of a moment. */
export function clockOf(moment: Date | string): Minutes {
  const local = new Date(new Date(moment).getTime() + 330 * MINUTE)
  return local.getUTCHours() * 60 + local.getUTCMinutes()
}

export const minutesBetween = (from: Date, to: Date): Minutes =>
  Math.floor((to.getTime() - from.getTime()) / MINUTE)

/** A time box holds text. The API gets minutes. */
export const clockText = z.string().transform((text, context) => {
  const minutes = parseClock(text)
  if (minutes !== null) return minutes
  context.addIssue({ code: "custom", message: "Use a time, such as 09:30." })
  return z.NEVER
})
