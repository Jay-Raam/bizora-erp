import { create } from "zustand"
import type { ReportTable } from "@/shared/reports/report"

export type PrintSheet = {
  title: string
  /** The days or the month it is about, and the branch. */
  about: string
  tables: ReportTable[]
  notes: string[]
}

/** What goes on paper instead of the screen, while something is being printed. */
export const usePrintSheet = create<{
  sheet: PrintSheet | null
  print: (sheet: PrintSheet) => void
  done: () => void
}>((set) => ({
  sheet: null,
  print: (sheet) => set({ sheet }),
  done: () => set({ sheet: null }),
}))
