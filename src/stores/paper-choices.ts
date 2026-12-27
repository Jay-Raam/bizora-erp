import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { PaperChoices } from "@/shared/documents/paper-choices"

/** What this person chose for their last paper, kept in their browser. */
export const usePaperChoices = create<{
  choices: PaperChoices
  setChoices: (choices: PaperChoices) => void
}>()(
  persist(
    (set) => ({
      choices: { dueDate: true, payment: true, signature: false, color: true },
      setChoices: (choices) => set({ choices }),
    }),
    { name: "keel-paper-choices", version: 1 }
  )
)
