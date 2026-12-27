import type { Metadata } from "next"
import { ContactPage } from "@/features/contacts/contact-page"

export const metadata: Metadata = { title: "Vendor" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/purchases/vendors/[contact]">) {
  return <ContactPage side="purchases" id={(await params).contact} />
}
