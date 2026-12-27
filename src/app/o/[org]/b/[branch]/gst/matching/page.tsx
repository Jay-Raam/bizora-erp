import type { Metadata } from "next"
import { GstMatching } from "@/features/gst/gst-matching"

export const metadata: Metadata = { title: "Purchases and GSTR-2B" }

export default function Page() {
  return <GstMatching />
}
