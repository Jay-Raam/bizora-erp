import { formatDate } from "./dates"

const INDIA_OFFSET = 5.5 * 60 * 60_000

/** "23 Dec 2026, 4:05 pm", in Indian time wherever the person is. */
export function formatMoment(iso: string): string {
  const local = new Date(Date.parse(iso) + INDIA_OFFSET)
  const hours = local.getUTCHours()
  const minutes = String(local.getUTCMinutes()).padStart(2, "0")
  return `${formatDate(local.toISOString().slice(0, 10))}, ${hours % 12 || 12}:${minutes} ${hours < 12 ? "am" : "pm"}`
}
