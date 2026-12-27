import type { Metadata } from "next"
import { RoleEditor } from "@/features/roles/role-form"

export const metadata: Metadata = { title: "New role" }

export default async function NewRolePage({
  searchParams,
}: PageProps<"/o/[org]/b/[branch]/settings/roles/new">) {
  const { copy } = await searchParams
  return <RoleEditor copyOf={typeof copy === "string" ? copy : undefined} />
}
