import { useRef, useState } from "react"
import {
  FileTextIcon,
  ImageIcon,
  PaperclipIcon,
  PlusIcon,
  ReceiptTextIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { DocumentsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useSettled } from "@/lib/use-settled"
import type { MessageContent } from "@/shared/chat/chat.schema"
import { CHAT_FILES, formatBytes } from "@/shared/chat/files"
import { formatMoney } from "@/shared/money"
import { rightFor } from "@/shared/permissions"
import {
  ALL_DOCUMENT_KINDS,
  DOCUMENT_KINDS,
  type DocumentKind,
} from "@/shared/trade/document-kinds"
import { whyNot } from "./chat-files"

type SharedRecord = NonNullable<MessageContent["record"]>
/** Chosen, but not sent yet. */
export type Attached =
  | { id: string; kind: "photo" | "file"; file: File }
  | { id: string; kind: "record"; record: SharedRecord }

const MOST_AT_ONCE = 10
const ENDINGS = Object.keys(CHAT_FILES)
  .filter((ending) => ending !== "webm" && ending !== "m4a")
  .map((ending) => `.${ending}`)
  .join(",")

/** Checks what was chosen, and says why something cannot go. */
export function takeFiles(files: File[], asPhoto: boolean): Attached[] {
  if (files.length > MOST_AT_ONCE) toast.error(`${MOST_AT_ONCE} at most at one time.`)
  return files.slice(0, MOST_AT_ONCE).flatMap((file) => {
    const problem = whyNot(file, asPhoto)
    if (problem) toast.error(problem)
    return problem
      ? []
      : [{ id: crypto.randomUUID(), kind: asPhoto ? "photo" : "file", file }]
  })
}

export function AttachMenu({
  maySendFiles,
  onAttach,
}: {
  maySendFiles: boolean
  onAttach: (attached: Attached[]) => void
}) {
  const { settings } = useWorkspace()
  const photos = useRef<HTMLInputElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const [choosing, setChoosing] = useState(false)
  const kinds = ALL_DOCUMENT_KINDS.filter((kind) => {
    const right = rightFor(kind, "view")
    return right !== undefined && settings.can(right)
  })
  if (!maySendFiles && kinds.length === 0) return null
  return (
    <>
      <Input
        ref={photos}
        type="file"
        multiple
        accept="image/*"
        aria-label="Photos to send"
        className="hidden"
        onChange={(event) => {
          onAttach(takeFiles([...(event.target.files ?? [])], true))
          event.target.value = ""
        }}
      />
      <Input
        ref={files}
        type="file"
        multiple
        accept={ENDINGS}
        aria-label="Files to send"
        className="hidden"
        onChange={(event) => {
          onAttach(takeFiles([...(event.target.files ?? [])], false))
          event.target.value = ""
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-lg" aria-label="Attach">
            <PlusIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          {maySendFiles && (
            <>
              <DropdownMenuItem onSelect={() => photos.current?.click()}>
                <ImageIcon /> Photos
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => files.current?.click()}>
                <PaperclipIcon /> File, up to 10 MB
              </DropdownMenuItem>
            </>
          )}
          {kinds.length > 0 && (
            <DropdownMenuItem onSelect={() => setChoosing(true)}>
              <ReceiptTextIcon /> Bill or invoice
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send a bill or invoice</DialogTitle>
            <DialogDescription>
              Everybody sees its number. Only people whose role allows it see the rest.
            </DialogDescription>
          </DialogHeader>
          <RecordChooser
            kinds={kinds}
            onChoose={(record) => {
              onAttach([{ id: crypto.randomUUID(), kind: "record", record }])
              setChoosing(false)
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}

function RecordChooser({
  kinds,
  onChoose,
}: {
  kinds: DocumentKind[]
  onChoose: (record: SharedRecord) => void
}) {
  const { at } = useWorkspace().settings
  const [kind, setKind] = useState<DocumentKind>(
    kinds.includes("bill") ? "bill" : kinds[0]
  )
  const [search, setSearch] = useState("")
  const settled = useSettled(search.trim())
  const query = useApi(
    DocumentsDocument,
    { at, kind, first: 10, search: settled || null },
    { keepPrevious: true }
  )
  const rows = query.data?.documents.rows ?? []
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Select value={kind} onValueChange={(value) => setKind(value as DocumentKind)}>
        <SelectTrigger className="w-full" aria-label="What to send">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {kinds.map((one) => (
            <SelectItem key={one} value={one}>
              {DOCUMENT_KINDS[one].label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        type="search"
        aria-label="Search by number or name"
        placeholder="Search by number or name"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
        {rows.map((row) => {
          const number = row.number ?? "Draft"
          return (
            <li key={row.id}>
              <Button
                variant="ghost"
                className="h-auto w-full justify-between gap-3 rounded-none px-3 py-2 text-left font-normal"
                onClick={() => onChoose({ kind, id: row.id, number })}
              >
                <span className="min-w-0">
                  <span className="block font-medium">{number}</span>
                  <span className="block truncate text-muted-foreground">
                    {row.contact}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">{formatMoney(row.total)}</span>
              </Button>
            </li>
          )
        })}
        {rows.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">
            {query.isPending ? "Loading" : "Nothing found."}
          </li>
        )}
      </ul>
    </div>
  )
}

/** What goes with the next message, each with a way to take it off again. */
export function AttachedList({
  attached,
  onRemove,
}: {
  attached: Attached[]
  onRemove: (id: string) => void
}) {
  if (attached.length === 0) return null
  return (
    <ul className="mb-2 flex flex-wrap gap-2" aria-label="Goes with the message">
      {attached.map((one) => {
        const name =
          one.kind === "record"
            ? `${DOCUMENT_KINDS[one.record.kind].label} ${one.record.number}`
            : one.file.name
        const Icon =
          one.kind === "photo"
            ? ImageIcon
            : one.kind === "file"
              ? FileTextIcon
              : ReceiptTextIcon
        return (
          <li
            key={one.id}
            className="flex max-w-full items-center gap-2 rounded-lg bg-muted py-1 pr-1 pl-2.5 text-sm"
          >
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{name}</span>
            {one.kind === "file" && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatBytes(one.file.size)}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Take off ${name}`}
              onClick={() => onRemove(one.id)}
            >
              <XIcon />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
