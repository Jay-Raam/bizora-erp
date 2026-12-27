import type { Metadata } from "next"
import { MyPayslipPage } from "@/features/payroll/payslip-page"

export const metadata: Metadata = { title: "My payslip" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/people/me/payslips/[payslip]">) {
  return <MyPayslipPage id={(await params).payslip} />
}
