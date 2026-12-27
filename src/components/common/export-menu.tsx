"use client"

import { useMutation } from "@tanstack/react-query"
import { DownloadIcon, LoaderCircleIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { messageOf } from "@/lib/api"
import { download, fileName } from "@/lib/download"
import { reportToCsv, type Report } from "@/shared/reports/report"
import { usePrintSheet } from "@/stores/print-sheet"

/** Takes a report or a list out as a CSV file, or on paper and as a PDF. */
export function ExportMenu({
  title,
  about,
  load,
}: {
  title: string
  about: string
  /** Gets everything again from the API, which checks the right and writes it into the history. */
  load: (format: "CSV" | "PDF") => Promise<Report>
}) {
  const { can } = useWorkspace()
  const print = usePrintSheet((store) => store.print)
  const take = useMutation({
    mutationFn: load,
    onSuccess: ({ tables, notes, shortened }, format) => {
      if (shortened)
        toast.warning("Only the first rows fit. Choose fewer days for the rest.")
      if (format === "PDF") print({ title, about, tables, notes })
      else download(`${fileName(title, about)}.csv`, reportToCsv(tables), "text/csv")
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  if (!can("export.view")) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={take.isPending}>
          {take.isPending ? (
            <LoaderCircleIcon className="animate-spin" />
          ) : (
            <DownloadIcon />
          )}
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => take.mutate("CSV")}>CSV file</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => take.mutate("PDF")}>
          Print or save as PDF
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
