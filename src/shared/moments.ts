import { formatDate } from "./dates"

const INDIA_OFFSET = 5.5 * 60 * 60_000

const inIndia = (iso: string) => new Date(Date.parse(iso) + INDIA_OFFSET)

/** The calendar day in India. */
export const dayOf = (iso: string) => inIndia(iso).toISOString().slice(0, 10)

/** "4:05 pm" */
export function formatClock(iso: string): string {
  const local = inIndia(iso)
  const hours = local.getUTCHours()
  const minutes = String(local.getUTCMinutes()).padStart(2, "0")
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? "am" : "pm"}`
}

/** "23 Dec 2026, 4:05 pm", in Indian time wherever the person is. */
export const formatMoment = (iso: string) =>
  `${formatDate(dayOf(iso))}, ${formatClock(iso)}`
