import { create } from "zustand"

/** Somebody who was away for longer is asked for their PIN again. */
const STAYS_OPEN = 5 * 60_000

type ChatLockStore = {
  /** The PIN for the whole chat was entered. */
  isOpen: boolean
  /** Single chats that were opened with it. */
  opened: ReadonlySet<string>
  /** The window under "Security" is shown. */
  showsSecurity: boolean
}

const CLOSED = { isOpen: false, opened: new Set<string>() }
export const useChatLock = create<ChatLockStore>(() => ({
  ...CLOSED,
  showsSecurity: false,
}))

export const openLock = (chatId?: string) =>
  useChatLock.setState(({ opened }) =>
    chatId ? { opened: new Set(opened).add(chatId) } : { isOpen: true }
  )
export const showSecurity = (showsSecurity: boolean) =>
  useChatLock.setState({ showsSecurity })

let leftAt: number | null = null

/** While the chat is on the screen. Whoever leaves it or its window for long has locked it. */
export function watchLock(): () => void {
  const leave = () => {
    leftAt = Date.now()
  }
  const back = () => {
    if (leftAt !== null && Date.now() - leftAt > STAYS_OPEN) useChatLock.setState(CLOSED)
    leftAt = null
  }
  const look = () => (document.visibilityState === "hidden" ? leave() : back())
  back()
  document.addEventListener("visibilitychange", look)
  return () => {
    document.removeEventListener("visibilitychange", look)
    leave()
  }
}
