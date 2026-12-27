import type { Metadata } from "next"
import { ClosingScreen } from "@/features/accounting/closing-screen"

export const metadata: Metadata = { title: "Closing" }

export default function Page() {
  return <ClosingScreen />
}
