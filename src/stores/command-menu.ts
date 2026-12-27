import { create } from "zustand"

type CommandMenuStore = { open: boolean; setOpen: (open: boolean) => void }

export const useCommandMenu = create<CommandMenuStore>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}))
