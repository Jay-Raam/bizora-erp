import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocumentPage } from "@/features/trade/document-page"
import { kindAt } from "@/features/trade/kinds"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"

type Props = PageProps<"/o/[org]/b/[branch]/purchases/[documents]/[document]">

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const kind = kindAt("purchases", (await params).documents)
  return { title: kind && DOCUMENT_KINDS[kind].label }
}

export default async function Page({ params }: Props) {
  const { documents, document } = await params
  const kind = kindAt("purchases", documents)
  if (!kind) notFound()
  return <DocumentPage kind={kind} id={document} />
}
