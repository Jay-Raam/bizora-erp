import type { Metadata } from "next"
import { NewEmployee } from "@/features/people/new-employee"

export const metadata: Metadata = { title: "Add employee" }

export default function Page() {
  return <NewEmployee />
}
