import { create } from "zustand"

type ProofStore = {
  waiting: ((proved: boolean) => void) | null
  /** Opens the "confirm it's you" window. Resolves to true once the person has proved it. */
  ask: () => Promise<boolean>
  finish: (proved: boolean) => void
}

export const useProof = create<ProofStore>((set, get) => ({
  waiting: null,
  ask: () => {
    get().waiting?.(false)
    return new Promise((resolve) => set({ waiting: resolve }))
  },
  finish: (proved) => {
    get().waiting?.(proved)
    set({ waiting: null })
  },
}))
