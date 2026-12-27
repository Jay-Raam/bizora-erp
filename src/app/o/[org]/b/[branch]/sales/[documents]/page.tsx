import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocumentList } from "@/features/trade/document-list"
import { kindAt } from "@/features/trade/kinds"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"

type Props = PageProps<"/o/[org]/b/[branch]/sales/[documents]">

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const kind = kindAt("sales", (await params).documents)
  return { title: kind && DOCUMENT_KINDS[kind].plural }
}

export default async function Page({ params }: Props) {
  const kind = kindAt("sales", (await params).documents)
  if (!kind) notFound()
  return <DocumentList kind={kind} />
}
