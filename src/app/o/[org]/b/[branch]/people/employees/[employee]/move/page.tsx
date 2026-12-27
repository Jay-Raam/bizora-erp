import type { Metadata } from "next"
import { MoveEmployee } from "@/features/people/move-employee"

export const metadata: Metadata = { title: "Change work" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/people/employees/[employee]/move">) {
  return <MoveEmployee id={(await params).employee} />
}
