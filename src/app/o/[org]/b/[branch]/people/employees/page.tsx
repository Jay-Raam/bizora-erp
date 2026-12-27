import type { Metadata } from "next"
import { EmployeeList } from "@/features/people/employee-list"

export const metadata: Metadata = { title: "Employees" }

export default function Page() {
  return <EmployeeList />
}
