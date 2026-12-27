import type { Metadata } from "next"
import { PayslipPage } from "@/features/payroll/payslip-page"

export const metadata: Metadata = { title: "Payslip" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/people/payslips/[payslip]">) {
  return <PayslipPage id={(await params).payslip} />
}
