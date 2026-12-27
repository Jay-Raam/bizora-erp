import { readCsv } from "../csv"
import { readDay } from "../dates"
import { parseClock } from "./clock"
import type { PunchRow } from "./people.schema"

/** How many lines go to the server in one request. */
export const PUNCHES_AT_ONCE = 500

const CODE = [
  "employeecode",
  "empcode",
  "code",
  "employeeid",
  "empid",
  "userid",
  "enrollno",
]
const DATE = ["date", "punchdate", "attendancedate"]
const TIME = ["time", "punchtime"]
const BOTH = ["datetime", "punchdatetime", "timestamp", "logdate"]

/** "18:05:33" and "6:05 PM". */
function readTime(text: string): number | null {
  const match = /^(\d{1,2}:\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(text)
  const minutes = match && parseClock(match[1])
  if (minutes === null || !match) return null
  if (!match[2]) return minutes
  const hours = Math.floor(minutes / 60)
  if (hours < 1 || hours > 12) return null
  return (hours % 12) * 60 + (minutes % 60) + (match[2].toLowerCase() === "pm" ? 720 : 0)
}

/**
 * Reads a CSV file from a check-in device. Devices name their columns differently, so the usual
 * names are all understood. Throws a message for the person when a line cannot be read.
 */
export function readPunchFile(content: string): PunchRow[] {
  const separator = [",", ";", "\t"].find((mark) => content.split("\n")[0].includes(mark))
  const [first = [], ...lines] = readCsv(content, separator ?? ",")
  const headings = first.map((cell) => cell.toLowerCase().replace(/[^a-z]/g, ""))
  const find = (names: string[]) =>
    headings.findIndex((heading) => names.includes(heading))
  const [code, date, time, both] = [find(CODE), find(DATE), find(TIME), find(BOTH)]
  if (code < 0 || (both < 0 && (date < 0 || time < 0)))
    throw new Error(
      "The first line has to name the columns: Employee code, Date and Time."
    )
  return lines.map((cells, index) => {
    const [day, clock] =
      both >= 0
        ? [cells[both]?.split(/[ T]+/)[0], cells[both]?.split(/[ T]+/).slice(1).join(" ")]
        : [cells[date], cells[time]]
    const row = {
      code: cells[code] ?? "",
      date: readDay(day ?? ""),
      time: readTime(clock ?? ""),
    }
    if (row.code === "" || row.date === null || row.time === null)
      throw new Error(
        `Line ${index + 2} cannot be read: ${cells.join(", ").slice(0, 80)}`
      )
    return { code: row.code, date: row.date, time: row.time }
  })
}
