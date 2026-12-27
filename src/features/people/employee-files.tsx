"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { DownloadIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  EmployeeFilesDocument,
  MyFilesDocument,
  RemoveEmployeeFileDocument,
  type EmployeeFilesQuery,
} from "@/graphql/generated/graphql"
import { messageOf } from "@/lib/api"
import { fileAddress, uploadEmployeeFile } from "@/lib/employee-files"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { formatMoment } from "@/shared/moments"
import {
  FILE_KIND_LABELS,
  FILE_KINDS,
  FILE_TYPES,
  formatBytes,
  LARGEST_FILE,
  type FileKind,
} from "@/shared/people/files"

type Row = EmployeeFilesQuery["employeeFiles"][number]
type Person = { id: string; name: string }

/** Papers of one employee, for people with a right of its own. */
export function EmployeeFiles({ employee }: { employee: Person }) {
  const { at, can } = useWorkspace().settings
  const [adding, setAdding] = useState(false)
  const files = useApi(EmployeeFilesDocument, { at, employeeId: employee.id })
  const remove = useChange(RemoveEmployeeFileDocument, "File removed")
  if (files.isPending) return <Skeleton className="h-60" />
  if (files.isError)
    return <LoadError error={files.error} onRetry={() => files.refetch()} />
  const rows = files.data.employeeFiles
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Kept encrypted. The history shows who opened a file.
        </p>
        {can("employeeFile.add") && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> Add file
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <ListEmpty
          title="No files yet"
          hint="Add proof of identity, the appointment letter or certificates."
        />
      ) : (
        <FileRows
          rows={rows}
          actions={(row) =>
            can("employeeFile.delete") && (
              <ConfirmButton
                label="Remove"
                disabled={remove.isPending}
                title={`Remove ${row.name}?`}
                description="The file is deleted for good. This cannot be undone."
                confirmLabel="Remove for good"
                onConfirm={() => remove.mutate({ at, id: row.id })}
              />
            )
          }
        />
      )}
      {adding && <AddFileDialog employee={employee} onClose={() => setAdding(false)} />}
    </section>
  )
}

/** On "My work": what HR shares with the person. Shows nothing when there is nothing. */
export function MyFiles() {
  const { at } = useWorkspace().settings
  const { data } = useApi(MyFilesDocument, { at })
  if (!data || data.myFiles.length === 0) return null
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold tracking-tight">My files</h2>
      <FileRows rows={data.myFiles} />
    </section>
  )
}

function FileRows({
  rows,
  actions,
}: {
  rows: Row[]
  /** Only for people who look after the files. */
  actions?: (row: Row) => React.ReactNode
}) {
  const { organisation } = useWorkspace()
  return (
    <DividedList>
      {rows.map((row) => (
        <Item key={row.id} className="px-1 py-3">
          <ItemContent className="min-w-0">
            <ItemTitle className="break-all">
              {row.name}
              {actions && row.isShared && <Badge variant="secondary">Shared</Badge>}
            </ItemTitle>
            <ItemDescription>
              {FILE_KIND_LABELS[row.kind]}, {formatBytes(row.bytes)}. Added by{" "}
              {row.addedBy}, {formatMoment(row.addedAt)}
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button variant="outline" size="sm" asChild>
              <a
                href={fileAddress(organisation.slug, row.id)}
                download
                aria-label={`Download ${row.name}`}
              >
                <DownloadIcon /> Download
              </a>
            </Button>
            {actions?.(row)}
          </ItemActions>
        </Item>
      ))}
    </DividedList>
  )
}

function AddFileDialog({ employee, onClose }: { employee: Person; onClose: () => void }) {
  const { organisation } = useWorkspace()
  const refresh = useRefresh()
  const [kind, setKind] = useState<FileKind>("identity")
  const [isShared, setIsShared] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const isTooLarge = file !== null && file.size > LARGEST_FILE
  const add = useMutation({
    mutationFn: (chosen: File) =>
      uploadEmployeeFile({
        organisation: organisation.slug,
        employeeId: employee.id,
        kind,
        isShared,
        file: chosen,
      }),
    onSuccess: async () => {
      toast.success("File added")
      onClose()
      await refresh()
    },
  })
  const problem = isTooLarge
    ? "A file can have 4 MB at most."
    : add.isError
      ? messageOf(add.error)
      : null
  return (
    <Dialog open onOpenChange={(open) => !open && !add.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a file for {employee.name}</DialogTitle>
          <DialogDescription>
            A PDF, or a photo as JPG or PNG. 4 MB at most.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            if (file && !isTooLarge) add.mutate(file)
          }}
        >
          <Field>
            <FieldLabel htmlFor="kind">What it is</FieldLabel>
            <Select value={kind} onValueChange={(value) => setKind(value as FileKind)}>
              <SelectTrigger id="kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FILE_KINDS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {FILE_KIND_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field data-invalid={problem !== null}>
            <FieldLabel htmlFor="file">File</FieldLabel>
            <Input
              id="file"
              type="file"
              accept={FILE_TYPES.join(",")}
              aria-invalid={problem !== null}
              onChange={(event) => {
                add.reset()
                setFile(event.target.files?.[0] ?? null)
              }}
            />
            {problem && <FieldError>{problem}</FieldError>}
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="is-shared"
              checked={isShared}
              onCheckedChange={(checked) => setIsShared(checked === true)}
            />
            <FieldLabel htmlFor="is-shared" className="font-normal">
              {employee.name} may see it under My work
            </FieldLabel>
          </Field>
          {kind === "identity" && (
            <FieldDescription>
              For Aadhaar, keep only a copy where the first eight digits are hidden.
            </FieldDescription>
          )}
          <DialogFooter>
            <SubmitButton
              size="default"
              pending={add.isPending}
              disabled={add.isPending || !file || isTooLarge}
            >
              Add file
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
