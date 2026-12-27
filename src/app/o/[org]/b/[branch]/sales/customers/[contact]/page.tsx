import type { Metadata } from "next"
import { ContactPage } from "@/features/contacts/contact-page"

export const metadata: Metadata = { title: "Customer" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/sales/customers/[contact]">) {
  return <ContactPage side="sales" id={(await params).contact} />
}
