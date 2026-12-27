import type { Metadata } from "next"
import { LeaveList } from "@/features/people/leave-list"

export const metadata: Metadata = { title: "Leave" }

export default function Page() {
  return <LeaveList />
}
