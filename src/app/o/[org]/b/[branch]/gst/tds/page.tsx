import type { Metadata } from "next"
import { TdsScreen } from "@/features/gst/tds-screen"

export const metadata: Metadata = { title: "TDS on bills" }

export default function Page() {
  return <TdsScreen />
}
