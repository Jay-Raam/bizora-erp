"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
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
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ImportPunchesDocument } from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { PUNCHES_AT_ONCE, readPunchFile } from "@/shared/people/punch-file"

const MOST_BYTES = 5_000_000

/** Reads the whole file first, so that a wrong line is found before anything is sent. */
async function readFile(file: File) {
  try {
    if (file.size > MOST_BYTES)
      throw new Error("This file is too large. Use 5 MB at most.")
    const rows = readPunchFile(await file.text())
    if (rows.length === 0) throw new Error("This file has no check-ins.")
    return rows
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : "This file cannot be read.",
      "INVALID"
    )
  }
}

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [file, setFile] = useState<File | null>(null)
  const load = useMutation({
    mutationFn: async (chosen: File) => {
      const rows = await readFile(chosen)
      const result = { added: 0, known: 0, unknownCodes: new Set<string>() }
      for (let start = 0; start < rows.length; start += PUNCHES_AT_ONCE) {
        const { importPunches: part } = await callApi(ImportPunchesDocument, {
          at,
          rows: rows.slice(start, start + PUNCHES_AT_ONCE),
          isFirst: start === 0,
        })
        result.added += part.added
        result.known += part.known
        part.unknownCodes.forEach((code) => result.unknownCodes.add(code))
      }
      return result
    },
    // Some parts may have been saved before a problem, so refresh either way.
    onSettled: refresh,
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Load check-ins from a device</DialogTitle>
          <DialogDescription>
            Loading the same file twice is safe. Check-ins that are already here are left
            out.
          </DialogDescription>
        </DialogHeader>
        {load.data ? (
          <Result {...load.data} onClose={onClose} />
        ) : (
          <form
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault()
              if (file) load.mutate(file)
            }}
          >
            <Field data-invalid={load.isError}>
              <FieldLabel htmlFor="file">CSV file</FieldLabel>
              <Input
                id="file"
                type="file"
                accept=".csv,.txt,text/csv"
                onChange={(event) => {
                  load.reset()
                  setFile(event.target.files?.[0] ?? null)
                }}
              />
              <FieldDescription>
                The first line names the columns: Employee code, Date and Time.
              </FieldDescription>
              {load.isError && <FieldError>{messageOf(load.error)}</FieldError>}
            </Field>
            <DialogFooter>
              <SubmitButton
                size="default"
                pending={load.isPending}
                disabled={!file || load.isPending}
              >
                Load file
              </SubmitButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Result({
  added,
  known,
  unknownCodes,
  onClose,
}: {
  added: number
  known: number
  unknownCodes: Set<string>
  onClose: () => void
}) {
  const codes = [...unknownCodes]
  return (
    <>
      <div className="flex flex-col gap-2 text-sm" role="status">
        <p className="text-base font-medium">{added} check-ins added</p>
        {known > 0 && <p>{known} were here already.</p>}
        {codes.length > 0 && (
          <p className="text-due">
            Nobody has these employee codes, so their lines were left out:{" "}
            {codes.slice(0, 20).join(", ")}
            {codes.length > 20 && ` and ${codes.length - 20} more`}.
          </p>
        )}
      </div>
      <DialogFooter>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  )
}
