import { useState } from "react"
import Link from "next/link"
import { DownloadIcon, EyeIcon, FileTextIcon, ReceiptTextIcon } from "lucide-react"
import { ShownFile } from "@/components/common/file-preview"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { DocumentDocument } from "@/graphql/generated/graphql"
import { messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import type { MessageContent } from "@/shared/chat/chat.schema"
import { formatBytes, type SentFile } from "@/shared/chat/files"
import { formatMoney } from "@/shared/money"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { saveOnDevice, useChatFile } from "./chat-files"
import { VoicePlayer } from "./voice"

/** What a message carries besides its text. */
export function FilePart({ file }: { file: SentFile }) {
  if (file.seconds !== undefined) return <VoicePlayer file={file} />
  if (file.photo) return <PhotoPart file={file} photo={file.photo} />
  return <PaperPart file={file} />
}

function PhotoPart({
  file,
  photo,
}: {
  file: SentFile
  photo: NonNullable<SentFile["photo"]>
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        variant="ghost"
        aria-label={`Open photo ${file.name}`}
        className="mb-1 block h-auto max-w-full overflow-hidden rounded-lg p-0"
        onClick={() => setOpen(true)}
      >
        {/* It came inside the encrypted message, so there is no address for Next's image service. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt=""
          src={`data:image/jpeg;base64,${photo.thumb}`}
          width={photo.width}
          height={photo.height}
          className="max-h-72 w-60 object-cover"
        />
      </Button>
      <FileSheet file={file} open={open} onClose={() => setOpen(false)} />
    </>
  )
}

function PaperPart({ file }: { file: SentFile }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const content = useChatFile(file, false)
  const canShow = file.type === "pdf" || file.type === "jpg" || file.type === "png"
  const save = async () => {
    setSaving(true)
    const { data } = await content.refetch()
    if (data) saveOnDevice(data, file)
    setSaving(false)
  }
  return (
    <div className="mb-1 rounded-lg border bg-background/60 p-2">
      <div className="flex items-center gap-2.5">
        <FileTextIcon className="size-5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-medium break-all">{file.name}</span>
          <span className="text-xs opacity-80">{formatBytes(file.bytes)}</span>
        </span>
      </div>
      <div className="mt-2 flex gap-2">
        {canShow && (
          <Button
            variant="outline"
            size="xs"
            aria-label={`See ${file.name}`}
            onClick={() => setOpen(true)}
          >
            <EyeIcon /> See
          </Button>
        )}
        <Button
          variant="outline"
          size="xs"
          aria-label={`Download ${file.name}`}
          disabled={saving}
          onClick={save}
        >
          {saving ? <Spinner /> : <DownloadIcon />} Download
        </Button>
      </div>
      {content.isError && (
        <p className="mt-1 text-xs text-destructive">{messageOf(content.error)}</p>
      )}
      <FileSheet file={file} open={open} onClose={() => setOpen(false)} />
    </div>
  )
}

function FileSheet({
  file,
  open,
  onClose,
}: {
  file: SentFile
  open: boolean
  onClose: () => void
}) {
  const content = useChatFile(file, open)
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="w-full sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle className="text-lg break-all">{file.name}</SheetTitle>
          <SheetDescription>{formatBytes(file.bytes)}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col items-start gap-3 overflow-y-auto px-4 pb-4">
          {content.isPending && <Skeleton className="h-64 w-full" />}
          {content.isError && (
            <p className="text-sm text-destructive">{messageOf(content.error)}</p>
          )}
          {content.data && (
            <>
              <ShownFile file={content.data} label={file.name} />
              <Button
                variant="outline"
                size="sm"
                onClick={() => saveOnDevice(content.data, file)}
              >
                <DownloadIcon /> Download
              </Button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Asks the server like any page, so each reader sees only what their own role allows. */
export function RecordPart({
  record,
}: {
  record: NonNullable<MessageContent["record"]>
}) {
  const { settings, organisation, branches } = useWorkspace()
  const { label, path } = DOCUMENT_KINDS[record.kind]
  const query = useApi(DocumentDocument, { at: settings.at, id: record.id })
  const found = query.data?.document
  const slug = branches.find((branch) => branch.id === found?.branchId)?.slug
  return (
    <div className="mb-1 min-w-52 rounded-lg border bg-background/60 p-3">
      <p className="flex items-center gap-2 font-medium">
        <ReceiptTextIcon className="size-4 shrink-0" />
        {label} {found?.number ?? record.number}
      </p>
      {found ? (
        <>
          <p className="mt-1 break-words">{found.contact}</p>
          <p className="tabular-nums">{formatMoney(found.total)}</p>
          {slug && (
            <Button variant="outline" size="xs" asChild className="mt-2">
              <Link href={`/o/${organisation.slug}/b/${slug}${path}/${found.id}`}>
                Open {label.toLowerCase()}
              </Link>
            </Button>
          )}
        </>
      ) : (
        <p className="mt-1 text-xs opacity-80">
          {query.isError ? "Your role does not show this one." : "Loading"}
        </p>
      )}
    </div>
  )
}
