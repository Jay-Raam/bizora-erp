import type { Metadata } from "next"
import { RoleEditor } from "@/features/roles/role-form"

export const metadata: Metadata = { title: "Change role" }

export default async function EditRolePage({
  params,
}: PageProps<"/o/[org]/b/[branch]/settings/roles/[role]/edit">) {
  return <RoleEditor id={(await params).role} />
}
