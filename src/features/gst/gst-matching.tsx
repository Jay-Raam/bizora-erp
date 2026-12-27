"use client"

import { useState } from "react"
import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { BackLink } from "@/components/common/back-link"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ViewTab } from "@/components/common/view-tab"
import { Tabs, TabsList } from "@/components/ui/tabs"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PurchaseMatchDocument,
  SaveVendorReportsDocument,
  type MatchResult,
  type PurchaseMatchQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { formatDate, formatMonth } from "@/shared/dates"
import { readVendorReportFile, REPORTS_AT_ONCE } from "@/shared/gst-returns/vendor-report"
import { formatMoney, sum } from "@/shared/money"
import { PlaceFields } from "./place-fields"
import { useReturnPlace } from "./use-return-place"

type Row = PurchaseMatchQuery["purchaseMatch"]["documents"][number]

const RESULTS: Record<MatchResult, { label: string; hint: string }> = {
  different: {
    label: "Amounts differ",
    hint: "Compare the bill with the paper. One of the two sides has a mistake.",
  },
  onlyVendor: {
    label: "Not in our books",
    hint: "Enter the bill if the goods came. Otherwise ask the vendor why they reported it.",
  },
  onlyBooks: {
    label: "Not reported by the vendor",
    hint: "Ask the vendor to report it. Until then the tax may not be claimed.",
  },
  same: { label: "The same", hint: "Both sides agree." },
}
const ORDER: MatchResult[] = ["different", "onlyVendor", "onlyBooks", "same"]

export function GstMatching() {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const { at } = settings
  const place = useReturnPlace()
  const { gstin, month } = place
  const allowed = canEverywhere("gstMatching.view")
  const match = useApi(
    PurchaseMatchDocument,
    { at, gstin: gstin ?? "", month },
    { enabled: allowed && gstin !== undefined }
  )
  if (!allowed) return <NoAccess what="GST returns" />
  if (!gstin)
    return (
      <ListEmpty
        title="No GSTIN yet"
        hint="Add the GSTIN of your branches in Settings, under Organisation."
      />
    )
  const result = match.data?.purchaseMatch

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <div>
        <BackLink href={`${basePath}/gst`}>GST returns</BackLink>
        <PageHeader
          title="Purchases and GSTR-2B"
          description={`Our bills of ${formatMonth(month)} beside what the vendors reported to the government`}
        />
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <PlaceFields place={place} />
        {canEverywhere("gstMatching.add") && <FileField gstin={gstin} month={month} />}
      </div>
      {match.isPending && <Skeleton className="h-72" />}
      {match.isError && <LoadError error={match.error} onRetry={() => match.refetch()} />}
      {result && !result.hasFile && (
        <ListEmpty
          title="No GSTR-2B for this month yet"
          hint="On the government's portal open Returns, GSTR-2B, download the JSON file, and choose it above."
        />
      )}
      {result?.hasFile && <Results rows={result.documents} />}
    </div>
  )
}

function FileField({ gstin, month }: { gstin: string; month: string }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const load = useMutation({
    mutationFn: async (file: File) => {
      const read = readVendorReportFile(await file.text())
      if (read.gstin !== gstin) throw new Error(`This file is for ${read.gstin}.`)
      if (read.month !== month)
        throw new Error(
          `This file is for ${formatMonth(read.month)}. Choose that month first.`
        )
      // At least once, so that an empty file also replaces what was there.
      for (
        let start = 0;
        start === 0 || start < read.reports.length;
        start += REPORTS_AT_ONCE
      )
        await callApi(SaveVendorReportsDocument, {
          at,
          gstin,
          month,
          reports: read.reports.slice(start, start + REPORTS_AT_ONCE),
          isFirst: start === 0,
        })
      return read.reports.length
    },
    onSuccess: async (count) => {
      toast.success(`${count} documents read`)
      await refresh()
    },
  })
  return (
    <Field className="w-72" data-invalid={load.isError}>
      <FieldLabel htmlFor="file">GSTR-2B file (JSON)</FieldLabel>
      <Input
        id="file"
        type="file"
        accept=".json,application/json"
        disabled={load.isPending}
        onChange={(event) => {
          const [file] = event.target.files ?? []
          if (file) load.mutate(file)
          // So that the same file can be chosen again after it was put right.
          event.target.value = ""
        }}
      />
      {load.isPending && <FieldDescription>Reading the file</FieldDescription>}
      {/* Written for people, both by the reader of the file and by the API. */}
      {load.isError && <FieldError>{load.error.message}</FieldError>}
    </Field>
  )
}

function Results({ rows }: { rows: Row[] }) {
  const of = (result: MatchResult) => rows.filter((row) => row.result === result)
  const [view, setView] = useState<MatchResult>(
    ORDER.find((result) => of(result).length > 0) ?? "same"
  )
  const shown = of(view)
  return (
    <section className="flex flex-col gap-4">
      <Tabs
        value={view}
        onValueChange={(value) => setView(value as MatchResult)}
        className="-mx-4 no-scrollbar max-w-[100vw] overflow-x-auto overflow-y-hidden px-4 md:mx-0 md:px-0"
      >
        <TabsList>
          {ORDER.map((result) => (
            <ViewTab key={result} value={result}>
              {RESULTS[result].label}
              <span className="text-xs text-muted-foreground">{of(result).length}</span>
            </ViewTab>
          ))}
        </TabsList>
      </Tabs>
      <p className="text-sm text-muted-foreground">
        {RESULTS[view].hint}{" "}
        {shown.length > 0 &&
          `Tax: ${formatMoney(sum(shown.map((row) => (row.vendorSays ?? row.booksSay)!.tax)))}.`}
      </p>
      {shown.length === 0 ? (
        <ListEmpty title="Nothing here" hint="Choose another view above." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Vendor</TableHead>
              <TableHead>Number</TableHead>
              <TableHead className="hidden sm:table-cell">Date</TableHead>
              <TableHead className="text-right">Tax reported</TableHead>
              <TableHead className="text-right">Tax in our books</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => (
              <MatchRow key={row.id} row={row} />
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  )
}

function MatchRow({ row }: { row: Row }) {
  const { basePath } = useWorkspace()
  const amounts = (side: Row["booksSay"]) =>
    side ? (
      <>
        {formatMoney(side.tax)}
        <span className="block text-xs text-muted-foreground">
          on {formatMoney(side.taxable)}
        </span>
      </>
    ) : (
      <span className="text-muted-foreground">None</span>
    )
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className="whitespace-normal">
        {row.vendor}
        {row.vendorSays && !row.claimable && (
          <span className="block text-xs text-due">
            The portal says: cannot be claimed
          </span>
        )}
      </TableCell>
      <TableCell>
        {row.link ? (
          <Link
            href={`${basePath}${row.link}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {row.number}
          </Link>
        ) : (
          row.number
        )}
      </TableCell>
      <TableCell className="hidden sm:table-cell">{formatDate(row.date)}</TableCell>
      <TableCell className="text-right">{amounts(row.vendorSays)}</TableCell>
      <TableCell className="text-right">{amounts(row.booksSay)}</TableCell>
    </TableRow>
  )
}
