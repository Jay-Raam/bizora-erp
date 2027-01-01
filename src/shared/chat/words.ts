/**
 * Words that are not wanted in the chat. The server cannot read messages, so this runs on the
 * device of who writes, and again on the device of who reads. The server uses it for what it can
 * read, such as the name of a group.
 */

export type WordRules = { isOn: boolean; usesStarter: boolean; words: string[] }
export const MOST_WORDS = 500

/** A star at the end means: with any ending. The owner adds more, or switches these off. */
// prettier-ignore
const STARTER = [
  // English
  "fuck*", "motherfuck*", "shit", "shitty", "bullshit", "bitch*", "bastard*", "asshole*",
  "dickhead*", "cunt*", "slut*", "whore*", "wanker*", "piss off", "stfu",
  // Tamil in English letters
  "punda", "pundai", "pundaiya", "pundaiku", "pundamavan*", "otha", "oththa", "okkala*", "thevdiya*", "thevidiya*", "thevadiya*", "koothi*",
  "koodhi*", "oombu*", "mayiru", "mairu", "naaye",
  // Tamil
  "புண்டை*", "புண்ட", "ஓத்தா", "ஒத்தா", "ஒக்காள*", "தேவடியா*", "தேவிடியா*", "கூதி*", "சுண்ணி*",
  "ஊம்பு*", "மயிரு", "நாயே",
  // Hindi in English letters
  "chutiya*", "bhosdi*", "madarchod*", "behenchod*", "gaandu*",
]

/** Signs that stand in for a letter they look like. */
const LOOKS_LIKE: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
  "!": "i",
}
/** Takes no room on the screen, so nobody would notice it inside a word. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g

/** Small letters, without accents on them. The signs of Tamil stay. */
const plain = (text: string) =>
  text
    .replace(INVISIBLE, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .toLowerCase()
const withLetters = (text: string) =>
  /\p{L}/u.test(text)
    ? text.replace(/[013457@$!]/g, (sign) => LOOKS_LIKE[sign] ?? sign)
    : text
const onlyLetters = (text: string) => text.replace(/[^\p{L}\p{M}]/gu, "")

type Pattern = { exact: RegExp; open: RegExp; letters: string }

/** "baaad" is "bad", but "as" is not "ass": each letter at least as often as in the word. */
function makePattern(word: string): Pattern {
  const letters = word.replace(/\*$/, "")
  const runs = [...letters.matchAll(/(.)\1*/gu)].map(([run, letter]) => {
    const count = [...run].length
    return count === 1 ? `${letter}+` : `${letter}{${count},}`
  })
  const source = runs.join("")
  return {
    exact: new RegExp(`^${source}$`, "u"),
    open: new RegExp(`^${source}${word.endsWith("*") ? "[\\p{L}\\p{M}]*" : ""}$`, "u"),
    letters,
  }
}

type Part = { text: string; from: number; to: number }
type Found = { from: number; to: number }

const partsOf = (text: string, pattern: RegExp): Part[] =>
  [...text.matchAll(pattern)].map((match) => ({
    text: match[0],
    from: match.index,
    to: match.index + match[0].length,
  }))

/** Cleans a word of the list. Empty for one that cannot be used. */
export function readWord(typed: string): string {
  const words = plain(typed).trim().split(/\s+/)
  const clean = words.map((word) => onlyLetters(withLetters(word))).join(" ")
  const ending = /\*\s*$/.test(typed) ? "*" : ""
  return onlyLetters(clean).length < 2 || clean.length > 40 || words.length > 4
    ? ""
    : clean + ending
}

export type WordFilter = {
  /** The first unwanted word as it was written, or null. */
  find: (text: string) => string | null
  /** The same text with stars in place of unwanted words. */
  hide: (text: string) => string
}

export function makeFilter({ isOn, usesStarter, words }: WordRules): WordFilter {
  const list = isOn ? [...new Set([...(usesStarter ? STARTER : []), ...words])] : []
  if (list.length === 0) return { find: () => null, hide: (text) => text }

  // By their first letter, so that a long list does not make a long chat slow.
  const single = new Map<string, Pattern[]>()
  const phrases: Pattern[][] = []
  for (const word of list) {
    const pieces = word.split(" ").filter(Boolean).map(makePattern)
    if (pieces.length > 1) phrases.push(pieces)
    else if (pieces.length === 1) {
      const [letter] = [...pieces[0].letters]
      single.set(letter, [...(single.get(letter) ?? []), pieces[0]])
    }
  }
  const isListed = (word: string, kind: "exact" | "open") =>
    word !== "" &&
    (single.get([...word][0]) ?? []).some((pattern) => pattern[kind].test(word))

  /** "f**k": the letters that are shown fit, and so does the length. */
  function isCovered(chunk: string) {
    const trimmed = chunk.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")
    if (!/^\p{L}[\p{L}\p{M}*#]*[*#][\p{L}\p{M}*#]*\p{L}$/u.test(trimmed)) return false
    const shown = [...trimmed]
    if (shown.length < 4) return false
    return (single.get(shown[0]) ?? []).some(({ letters }) => {
      const real = [...letters]
      return (
        real.length === shown.length &&
        shown.every((sign, index) => /[*#]/.test(sign) || sign === real[index])
      )
    })
  }

  function look(text: string): Found[] {
    const found: Found[] = []
    const chunks = partsOf(text, /\S+/g)
    for (const { text: raw, from, to } of chunks) {
      const chunk = plain(raw)
      const parts = partsOf(raw, /[\p{L}\p{M}\p{N}\p{Cf}]+/gu)
      const hits = parts.filter((part) => isListed(withLetters(plain(part.text)), "open"))
      if (hits.length > 0) {
        found.push(...hits.map((hit) => ({ from: from + hit.from, to: from + hit.to })))
        continue
      }
      // Signs between or in place of the letters: "b.a.d", "sh!t", "$hit".
      const joined = onlyLetters(withLetters(chunk.replace(/[!.,?]+$/, "")))
      const isSpelled = parts.length > 2 && parts.every((part) => part.text.length <= 2)
      if (isListed(joined, isSpelled ? "open" : "exact") || isCovered(chunk))
        found.push({ from, to })
    }
    // "b a d"
    for (let start = 0; start < chunks.length; start++) {
      let end = start
      while (end < chunks.length && /^\p{L}\p{M}*$/u.test(plain(chunks[end].text))) end++
      if (end - start < 3) continue
      const run = chunks.slice(start, end)
      if (isListed(run.map((chunk) => plain(chunk.text)).join(""), "exact"))
        found.push({ from: run[0].from, to: run.at(-1)!.to })
      start = end
    }
    if (phrases.length > 0) {
      const all = partsOf(text, /[\p{L}\p{M}\p{N}\p{Cf}]+/gu)
      const clean = all.map((part) => withLetters(plain(part.text)))
      for (const phrase of phrases)
        for (let start = 0; start + phrase.length <= all.length; start++)
          if (phrase.every((pattern, index) => pattern.open.test(clean[start + index])))
            found.push({ from: all[start].from, to: all[start + phrase.length - 1].to })
    }
    return found.toSorted((a, b) => a.from - b.from)
  }

  return {
    find: (text) => {
      const [first] = look(text)
      return first ? text.slice(first.from, first.to) : null
    },
    hide: (text) => {
      let shown = ""
      let done = 0
      for (const { from, to } of look(text)) {
        if (from < done) continue
        shown += `${text.slice(done, from)}***`
        done = to
      }
      return shown + text.slice(done)
    },
  }
}
