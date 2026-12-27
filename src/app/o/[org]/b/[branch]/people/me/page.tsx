import type { Metadata } from "next"
import { MyWork } from "@/features/people/my-work"

export const metadata: Metadata = { title: "My work" }

export default function Page() {
  return <MyWork />
}
