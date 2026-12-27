import type { Metadata } from "next"
import { GstCalendar } from "@/features/gst/gst-calendar"

export const metadata: Metadata = { title: "GST returns" }

export default function Page() {
  return <GstCalendar />
}
