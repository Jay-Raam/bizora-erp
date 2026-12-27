import type { Metadata } from "next"
import { ExpenseList } from "@/features/expenses/expense-list"

export const metadata: Metadata = { title: "Expenses" }

export default function Page() {
  return <ExpenseList />
}
