import type { Metadata } from "next"
import { RunScreen } from "@/features/payroll/run-screen"

export const metadata: Metadata = { title: "Payroll" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/people/payroll/[run]">) {
  return <RunScreen id={(await params).run} />
}
