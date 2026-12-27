import type { Metadata } from "next"
import { EmployeeProfile } from "@/features/people/employee-profile"

export const metadata: Metadata = { title: "Employee" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/people/employees/[employee]">) {
  return <EmployeeProfile id={(await params).employee} />
}
