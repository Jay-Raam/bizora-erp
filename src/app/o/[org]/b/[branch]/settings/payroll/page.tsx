import type { Metadata } from "next"
import { PayrollSettings } from "@/features/settings/payroll/payroll-settings"

export const metadata: Metadata = { title: "Payroll settings" }

export default function Page() {
  return <PayrollSettings />
}
