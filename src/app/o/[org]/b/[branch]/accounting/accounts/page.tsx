import type { Metadata } from "next"
import { AccountsScreen } from "@/features/accounting/accounts-screen"

export const metadata: Metadata = { title: "Chart of accounts" }

export default function Page() {
  return <AccountsScreen />
}
