import { create } from "zustand"

/** What the window asks for first. People with an authenticator app are always asked for that. */
export type ProofBy = "password" | "email"

type ProofStore = {
  by: ProofBy
  waiting: ((proved: boolean) => void) | null
  /** Opens the "confirm it's you" window. Resolves to true once the person has proved it. */
  ask: (by?: ProofBy) => Promise<boolean>
  finish: (proved: boolean) => void
}

export const useProof = create<ProofStore>((set, get) => ({
  by: "password",
  waiting: null,
  ask: (by = "password") => {
    get().waiting?.(false)
    return new Promise((resolve) => set({ waiting: resolve, by }))
  },
  finish: (proved) => {
    get().waiting?.(proved)
    set({ waiting: null })
  },
}))
