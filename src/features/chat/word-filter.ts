import { useEffect } from "react"
import { ApiError } from "@/lib/api"
import type { MessageContent } from "@/shared/chat/chat.schema"
import { makeFilter, type WordFilter, type WordRules } from "@/shared/chat/words"
import type { Opened } from "./chat-device"
import { useChatHome } from "./use-chat"

/** The list of the company on this device. It is checked before sending, and again when reading. */

const filters = new Map<string, WordFilter>()
/** Before the list has arrived, the starting one counts. */
let current = makeFilter({ isOn: true, usesStarter: true, words: [] })

export function filterOf(rules: WordRules): WordFilter {
  const name = JSON.stringify(rules)
  const known = filters.get(name)
  if (known) return known
  const filter = makeFilter(rules)
  filters.set(name, filter)
  return filter
}

const NOTHING = makeFilter({ isOn: false, usesStarter: false, words: [] })

/** What to show is known only with the list, so nothing is hidden while it loads. */
export function useWordFilter(): WordFilter {
  const rules = useChatHome().data?.chatHome.wordRules
  const filter = rules ? filterOf(rules) : NOTHING
  useEffect(() => {
    if (rules) current = filterOf(rules)
  }, [rules])
  return filter
}

/** Why a text cannot be sent, or null. */
export function whyNotClean(text: string): string | null {
  const found = current.find(text)
  return found && `"${found}" is not allowed here. Please write it in another way.`
}

/** Throws for whatever is about to leave this device. */
export function needClean({ text, file }: MessageContent) {
  const problem =
    whyNotClean(text) ?? (file?.photo ? null : whyNotClean(file?.name ?? ""))
  if (problem) throw new ApiError(problem, "INVALID", "text")
}

/** The message as it is shown. Somebody may have sent it with a changed or an old app. */
export function hideIn(opened: Opened, { hide }: WordFilter): Opened {
  if (opened.state !== "open") return opened
  const { content } = opened
  const { text, replyTo, file } = content
  return {
    state: "open",
    content: {
      ...content,
      text: hide(text),
      ...(replyTo && { replyTo: { ...replyTo, text: hide(replyTo.text) } }),
      ...(file && { file: { ...file, name: hide(file.name) } }),
    },
  }
}
