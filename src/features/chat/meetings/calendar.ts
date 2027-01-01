import { formatDate } from "@/shared/dates"
import { dayOf, formatClock } from "@/shared/moments"

export type Times = { startsAt: string; minutes: number }

export const endOf = ({ startsAt, minutes }: Times) =>
  new Date(Date.parse(startsAt) + minutes * 60_000).toISOString()

/** "2 Jan 2027, 4:00 pm to 4:30 pm" */
export const describeTimes = (times: Times) =>
  `${formatDate(dayOf(times.startsAt))}, ${formatClock(times.startsAt)} to ${formatClock(endOf(times))}`

/** The address that leads into the meeting. Only people of the company get any further. */
export const meetingLink = (organisation: string, chatId: string) =>
  `${location.origin}/o/${organisation}/b/all/chat?meeting=${chatId}`

const stamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d+/, "")
/** Some signs have a meaning in such a file. */
const plain = (text: string) =>
  text.replace(/[\\;,]/g, (sign) => `\\${sign}`).replace(/\r?\n/g, "\\n")

/** A file that Google, Outlook and Apple calendars understand, with a reminder of its own. */
export function saveToCalendar(
  title: string,
  times: Times,
  chatId: string,
  link: string
) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Bizora//Meetings//EN",
    "BEGIN:VEVENT",
    `UID:${chatId}@bizora`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(new Date(times.startsAt).toISOString())}`,
    `DTEND:${stamp(endOf(times))}`,
    `SUMMARY:${plain(title)}`,
    `DESCRIPTION:${plain(link)}`,
    `URL:${link}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${plain(title)}`,
    "TRIGGER:-PT10M",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ]
  const address = URL.createObjectURL(
    new Blob([`${lines.join("\r\n")}\r\n`], { type: "text/calendar" })
  )
  const file = document.createElement("a")
  file.href = address
  file.download = "meeting.ics"
  file.click()
  setTimeout(() => URL.revokeObjectURL(address), 10_000)
}
