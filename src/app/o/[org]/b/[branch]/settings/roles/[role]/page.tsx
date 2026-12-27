import type { Metadata } from "next"
import { RolePage } from "@/features/roles/role-page"

export const metadata: Metadata = { title: "Role" }

export default async function OneRolePage({
  params,
}: PageProps<"/o/[org]/b/[branch]/settings/roles/[role]">) {
  return <RolePage id={(await params).role} />
}
