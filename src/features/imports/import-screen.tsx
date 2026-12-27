"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { DownloadIcon } from "lucide-react"
import { toast } from "sonner"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountChoicesDocument,
  RunImportDocument,
  type RunImportMutation,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { download, fileName } from "@/lib/download"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import {
  IMPORT_KINDS,
  IMPORTS,
  MAX_IMPORT_ROWS,
  readRows,
  templateOf,
  type ImportKind,
} from "@/shared/imports/import"
import { readTable } from "./read-table"

type Chosen = { name: string; table: string[][] }
type Report = RunImportMutation["runImport"]

const rowsText = (count: number) => `${count} ${count === 1 ? "row" : "rows"}`

/** Keeps only the columns that are read, so a wide export from another program stays small. */
function tidy(kind: ImportKind, table: string[][]): string[][] {
  const read = readRows(kind, table)
  if ("problem" in read) throw new Error(read.problem)
  if (read.rows.length > MAX_IMPORT_ROWS)
    throw new Error(`Use ${MAX_IMPORT_ROWS} rows at most. Split the file.`)
  const { columns } = IMPORTS[kind]
  return [
    columns.map((column) => column.heading),
    ...read.rows.map((row) => columns.map((column) => row.values[column.key])),
  ]
}

export function ImportScreen() {
  const { settings, branch, openBranches } = useWorkspace()
  const refresh = useRefresh()
  const kinds = IMPORT_KINDS.filter((kind) => settings.can(IMPORTS[kind].right))
  const [picked, setKind] = useState<ImportKind | null>(null)
  const kind = picked ?? kinds[0]
  const [slug, setSlug] = useState(branch?.slug ?? openBranches[0]?.slug ?? "")
  const [date, setDate] = useState(todayInIndia)
  const [accountId, setAccountId] = useState("")
  const [file, setFile] = useState<Chosen | null>(null)
  const [report, setReport] = useState<Report | null>(null)

  const isFirstDay = kind === "openingStock" || kind === "openingBalances"
  // Stock and balances go into one branch. Records go where the person is working.
  const place = isFirstDay ? slug : (branch?.slug ?? null)
  const at = { ...settings.at, branch: place }
  const chosenBranch = openBranches.find((entry) => entry.slug === place)
  const accounts = useApi(
    AccountChoicesDocument,
    { at, purpose: "stock" },
    { enabled: kind === "openingStock" }
  )

  const run = useMutation({
    mutationFn: ({ table, save }: { table: string[][]; save: boolean }) =>
      callApi(RunImportDocument, {
        at,
        kind,
        table: table.map((cells) => ({ cells })),
        save,
        branchId: isFirstDay ? (chosenBranch?.id ?? null) : null,
        date: isFirstDay ? date : null,
        accountId: accountId || null,
      }),
    onSuccess: async ({ runImport }) => {
      setReport(runImport)
      if (!runImport.saved) return
      setFile(null)
      toast.success(
        runImport.waiting
          ? "Sent for approval"
          : `${rowsText(runImport.rows)} of ${IMPORTS[kind].label.toLowerCase()} brought in`
      )
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })

  if (!kind) return <NoAccess what="importing" />

  // A report only holds for the choices it was made with.
  const startAgain = () => setReport(null)

  const choose = async (chosen: File) => {
    setFile(null)
    startAgain()
    try {
      setFile({ name: chosen.name, table: tidy(kind, await readTable(chosen)) })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The file could not be read.")
    }
  }

  const ready = report && !report.saved && report.problems.length === 0

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title="Import data"
        description="Bring in what you have in Excel. Every row is checked first, and nothing is saved if one is wrong."
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="import-kind">What to bring in</FieldLabel>
          <NativeSelect
            id="import-kind"
            className="w-full"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as ImportKind)
              setFile(null)
              startAgain()
            }}
          >
            {kinds.map((entry) => (
              <NativeSelectOption key={entry} value={entry}>
                {IMPORTS[entry].label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription>{IMPORTS[kind].hint}</FieldDescription>
        </Field>
        {isFirstDay ? (
          <>
            <Field>
              <FieldLabel htmlFor="import-branch">Branch</FieldLabel>
              <NativeSelect
                id="import-branch"
                className="w-full"
                value={slug}
                onChange={(event) => {
                  setSlug(event.target.value)
                  setAccountId("")
                  startAgain()
                }}
              >
                {openBranches.map((entry) => (
                  <NativeSelectOption key={entry.slug} value={entry.slug}>
                    {entry.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="import-date">As on</FieldLabel>
              <Input
                id="import-date"
                type="date"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value)
                  startAgain()
                }}
              />
            </Field>
          </>
        ) : (
          <p className="self-center text-sm text-muted-foreground">
            {branch
              ? `They are added to ${branch.name}.`
              : "They are added to every branch."}
          </p>
        )}
        {kind === "openingStock" && (
          <Field>
            <FieldLabel htmlFor="import-account">Booked against</FieldLabel>
            <NativeSelect
              id="import-account"
              className="w-full"
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value)
                startAgain()
              }}
            >
              <NativeSelectOption value="">Choose an account</NativeSelectOption>
              {(accounts.data?.accountChoices ?? []).map((account) => (
                <NativeSelectOption key={account.id} value={account.id}>
                  {account.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>Usually your capital account.</FieldDescription>
          </Field>
        )}
      </div>

      <div className="flex flex-col gap-4 border-t pt-5">
        <div>
          <Button
            variant="outline"
            onClick={() =>
              download(
                `${fileName(IMPORTS[kind].label)}.csv`,
                templateOf(kind),
                "text/csv"
              )
            }
          >
            <DownloadIcon /> Download the template
          </Button>
        </div>
        <Field>
          <FieldLabel htmlFor="import-file">Your file</FieldLabel>
          <Input
            key={kind}
            id="import-file"
            type="file"
            accept=".xlsx,.csv,.txt"
            onChange={(event) => {
              const [chosen] = event.target.files ?? []
              if (chosen) void choose(chosen)
              // So that the same file can be chosen again after it was put right.
              event.target.value = ""
            }}
          />
          <FieldDescription>
            {file
              ? `${file.name}: ${rowsText(file.table.length - 1)}.`
              : `Excel or CSV, ${MAX_IMPORT_ROWS} rows at most. The first line holds the headings.`}
          </FieldDescription>
        </Field>
        {file && !ready && (
          <Button
            className="self-start"
            disabled={run.isPending}
            onClick={() => run.mutate({ table: file.table, save: false })}
          >
            {run.isPending && <Spinner />} Check the file
          </Button>
        )}
      </div>

      {report && report.problems.length > 0 && (
        <section className="flex flex-col gap-3" aria-live="polite">
          <Alert variant="destructive">
            <AlertTitle>Nothing was saved</AlertTitle>
            <AlertDescription>
              Put these right in your file and choose it again.
            </AlertDescription>
          </Alert>
          <Table aria-label="What is wrong">
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Line</TableHead>
                <TableHead className="w-40">Column</TableHead>
                <TableHead>What is wrong</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.problems.slice(0, 100).map((problem, index) => (
                <TableRow key={index}>
                  <TableCell>{problem.line}</TableCell>
                  <TableCell>{problem.column}</TableCell>
                  <TableCell className="whitespace-normal">{problem.message}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {report.problems.length > 100 && (
            <p className="text-sm text-muted-foreground">
              {report.problems.length - 100} more are not shown.
            </p>
          )}
        </section>
      )}

      {file && ready && (
        <Alert aria-live="polite">
          <AlertTitle>
            {rowsText(report.rows)} {report.rows === 1 ? "is" : "are"} ready
          </AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            Nothing is saved yet.
            <Button
              disabled={run.isPending}
              onClick={() => run.mutate({ table: file.table, save: true })}
            >
              {run.isPending && <Spinner />} Bring them in
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
