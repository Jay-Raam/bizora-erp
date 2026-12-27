import type { Metadata } from "next"
import { GstReturn } from "@/features/gst/gst-return"

export const metadata: Metadata = { title: "GST return" }

export default function Page() {
  return <GstReturn />
}
