import type { Metadata } from "next"
import { BudgetScreen } from "@/features/budgets/budget-screen"

export const metadata: Metadata = { title: "Budgets" }

export default function Page() {
  return <BudgetScreen />
}
