import type { Metadata } from "next"
import { TrialBalance } from "@/features/accounting/trial-balance"

export const metadata: Metadata = { title: "Trial balance" }

export default function Page() {
  return <TrialBalance />
}
