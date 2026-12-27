import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DocumentEditor } from "@/features/trade/document-editor"
import { kindAt } from "@/features/trade/kinds"
import { DOCUMENT_KINDS, isNote } from "@/shared/trade/document-kinds"

type Props = PageProps<"/o/[org]/b/[branch]/purchases/[documents]/new">

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const kind = kindAt("purchases", (await params).documents)
  return { title: kind && `New ${DOCUMENT_KINDS[kind].label.toLowerCase()}` }
}

export default async function Page({ params, searchParams }: Props) {
  const kind = kindAt("purchases", (await params).documents)
  const { contact } = await searchParams
  // Notes are made from the invoice or bill they reduce.
  if (!kind || isNote(kind)) notFound()
  return (
    <DocumentEditor
      kind={kind}
      contactId={typeof contact === "string" ? contact : undefined}
    />
  )
}
