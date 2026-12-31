import { create } from "zustand"

type Note =
  | { type: "typing" | "news" | "progress"; chat: string; to: string[] }
  /** One step of setting up a call, encrypted for the people of the chat. */
  | { type: "call"; chat: string; to: string[]; sealed: string }

type ChatLineStore = {
  /** True while the relay tells at once when something is new. */
  isOpen: boolean
  /** Who has the app open now. */
  here: ReadonlySet<string>
  /** Who is typing in which chat, as "chat person". */
  typing: ReadonlySet<string>
  /** Tells people that something happened. Without a line it does nothing: they ask by themselves. */
  tell: (note: Note) => void
}

export const useChatLine = create<ChatLineStore>(() => ({
  isOpen: false,
  here: new Set(),
  typing: new Set(),
  tell: () => {},
}))
