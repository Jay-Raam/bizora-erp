import { daysBetween, type IsoDate } from "@/shared/dates"
import type { Paise } from "@/shared/money"

/** Calculations about bank lines, with no database in them. */

type Moved = { date: IsoDate; amount: Paise; balance: Paise }
export type StoredLine = Moved & { position: number }

/** What was in the account before a line. */
export const openingOf = (line: Moved): Paise => line.balance - line.amount

const isSame = (one: Moved, other: Moved) =>
  one.date === other.date && one.amount === other.amount && one.balance === other.balance

/**
 * Says at which position the first line of a file belongs. Files may overlap what is stored, on
 * either side. Returns null when there is a gap between them, or they are of different accounts.
 *
 * `stored` holds the lines of the same days as the file, and the very first and last ones.
 */
export function placeLines(file: Moved[], stored: StoredLine[]): number | null {
  if (stored.length === 0) return 0
  const at = new Map(stored.map((line) => [line.position, line]))
  const first = at.get(Math.min(...at.keys()))!
  const last = at.get(Math.max(...at.keys()))!
  // Every line inside the stored range has to be the one that is there.
  const fits = (start: number) =>
    file.every((line, index) => {
      const position = start + index
      if (position < first.position || position > last.position) return true
      const there = at.get(position)
      return there !== undefined && isSame(there, line)
    })
  const starts = [
    ...stored.filter((line) => isSame(line, file[0])).map((line) => line.position),
    ...file.flatMap((line, index) =>
      isSame(line, first) ? [first.position - index] : []
    ),
  ].filter(fits)
  // Lines of one day can look the same, and then several places fit. The one that adds the least
  // is right, because a line that is already here must not come twice.
  const added = (start: number) =>
    file.filter((_, index) => {
      const position = start + index
      return position < first.position || position > last.position
    }).length
  const [shared] = starts.sort((one, other) => added(one) - added(other))
  if (shared !== undefined) return shared

  const newest = file[file.length - 1]
  if (openingOf(file[0]) === last.balance && file[0].date >= last.date)
    return last.position + 1
  if (newest.balance === openingOf(first) && newest.date <= first.date)
    return first.position - file.length
  return null
}

export type OpenLine = {
  id: string
  date: IsoDate
  amount: Paise
  /** The description and the reference together. */
  text: string
  /** The journal written for this line. */
  journalId: string | null
}
export type OpenEntry = {
  /** The entry and the number of its line. */
  id: string
  entryId: string
  date: IsoDate
  amount: Paise
  reference: string
  journalId: string | null
  reversesId: string | null
}

export const SUGGESTION_REASONS = ["written", "reference", "amount", "cancelled"] as const
export type SuggestionReason = (typeof SUGGESTION_REASONS)[number]
export type Suggestion = {
  lineIds: string[]
  entryIds: string[]
  reason: SuggestionReason
}

/** A cheque may take days to reach the bank, and an entry may be written some days late. */
const DAYS_BEFORE = 10
const DAYS_AFTER = 5
/** With the same reference there is little doubt, so more days are fine. */
const DAYS_WITH_REFERENCE = 60
const SHORTEST_REFERENCE = 6

const dayNumber = (date: IsoDate) => daysBetween("2000-01-01", date)
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "")

/** The one that fits, or nothing when none or several do. Stops at the second. */
function onlyOne<Part>(parts: Part[], fits: (part: Part) => boolean): Part | undefined {
  let only: Part | undefined
  for (const part of parts) {
    if (!fits(part)) continue
    if (only !== undefined) return undefined
    only = part
  }
  return only
}

/**
 * Finds what clearly belongs together: one line and one entry, where neither could go with
 * anything else. Everything less certain is left to the person.
 */
export function suggestMatches(lines: OpenLine[], entries: OpenEntry[]): Suggestion[] {
  const found: Suggestion[] = []
  const freeLines = new Set(lines.map((line) => line.id))
  const freeEntries = new Set(entries.map((entry) => entry.id))

  // An entry and the one that cancels it never reach the bank.
  const byEntry = Map.groupBy(entries, (entry) => entry.entryId)
  for (const reversal of entries) {
    const cancelled = reversal.reversesId ? byEntry.get(reversal.reversesId) : undefined
    if (cancelled?.length !== 1 || byEntry.get(reversal.entryId)!.length !== 1) continue
    if (cancelled[0].amount + reversal.amount !== 0) continue
    found.push({
      lineIds: [],
      entryIds: [cancelled[0].id, reversal.id],
      reason: "cancelled",
    })
    freeEntries.delete(cancelled[0].id)
    freeEntries.delete(reversal.id)
  }

  // Worked out once, because many lines can have the same amount.
  const lineFacts = lines.map((line) => ({
    ...line,
    day: dayNumber(line.date),
    text: plain(line.text),
  }))
  const entryFacts = entries.map((entry) => ({
    ...entry,
    day: dayNumber(entry.date),
    reference: plain(entry.reference),
  }))
  type LineFacts = (typeof lineFacts)[number]
  type EntryFacts = (typeof entryFacts)[number]

  function pairUp(
    reason: SuggestionReason,
    fits: (line: LineFacts, entry: EntryFacts) => boolean
  ) {
    const entriesOf = Map.groupBy(
      entryFacts.filter((entry) => freeEntries.has(entry.id)),
      (entry) => entry.amount
    )
    const linesOf = Map.groupBy(
      lineFacts.filter((line) => freeLines.has(line.id)),
      (line) => line.amount
    )
    const pairs = [...linesOf].flatMap(([amount, sameLines]) =>
      sameLines.flatMap((line) => {
        const entry = onlyOne(entriesOf.get(amount) ?? [], (entry) => fits(line, entry))
        // The entry must not fit another line either.
        return entry && onlyOne(sameLines, (other) => fits(other, entry))
          ? [{ line, entry }]
          : []
      })
    )
    for (const { line, entry } of pairs) {
      found.push({ lineIds: [line.id], entryIds: [entry.id], reason })
      freeLines.delete(line.id)
      freeEntries.delete(entry.id)
    }
  }

  pairUp(
    "written",
    (line, entry) => !!line.journalId && line.journalId === entry.journalId
  )
  pairUp(
    "reference",
    (line, entry) =>
      entry.reference.length >= SHORTEST_REFERENCE &&
      Math.abs(line.day - entry.day) <= DAYS_WITH_REFERENCE &&
      line.text.includes(entry.reference)
  )
  pairUp("amount", (line, entry) => {
    const days = line.day - entry.day
    return days <= DAYS_BEFORE && days >= -DAYS_AFTER
  })
  return found
}

/** The days in which entries can go with these lines. */
export const daysToSearch = { before: DAYS_WITH_REFERENCE, after: DAYS_WITH_REFERENCE }
