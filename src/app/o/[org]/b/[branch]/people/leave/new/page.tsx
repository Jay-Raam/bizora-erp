import type { Metadata } from "next"
import { NewLeave } from "@/features/people/new-leave"

export const metadata: Metadata = { title: "Enter leave" }

export default function Page() {
  return <NewLeave />
}
