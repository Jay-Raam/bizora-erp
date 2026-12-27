import type { Metadata } from "next"
import { AttendanceScreen } from "@/features/people/attendance-screen"

export const metadata: Metadata = { title: "Attendance" }

export default function Page() {
  return <AttendanceScreen />
}
