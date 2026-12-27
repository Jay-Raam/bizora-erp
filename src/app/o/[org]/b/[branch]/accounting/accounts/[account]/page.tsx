import type { Metadata } from "next"
import { AccountStatement } from "@/features/accounting/account-statement"

export const metadata: Metadata = { title: "Account" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/accounting/accounts/[account]">) {
  return <AccountStatement accountId={(await params).account} />
}
