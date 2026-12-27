import type { Metadata } from "next"
import { BankScreen } from "@/features/bank/bank-screen"

export const metadata: Metadata = { title: "Bank matching" }

export default function Page() {
  return <BankScreen />
}
