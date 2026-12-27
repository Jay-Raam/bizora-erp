import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocumentEditor } from "@/features/trade/document-editor"
import { kindAt } from "@/features/trade/kinds"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"

type Props = PageProps<"/o/[org]/b/[branch]/purchases/[documents]/[document]/edit">

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const kind = kindAt("purchases", (await params).documents)
  return { title: kind && `Edit ${DOCUMENT_KINDS[kind].label.toLowerCase()}` }
}

export default async function Page({ params }: Props) {
  const { documents, document } = await params
  const kind = kindAt("purchases", documents)
  if (!kind) notFound()
  return <DocumentEditor kind={kind} documentId={document} />
}
