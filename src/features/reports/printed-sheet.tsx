"use client"

import { useEffect } from "react"
import { createPortal } from "react-dom"
import { OrganisationLogo } from "@/components/common/organisation-logo"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { usePrintSheet, type PrintSheet } from "@/stores/print-sheet"
import { todayInIndia, formatDate } from "@/shared/dates"
import { ReportTable } from "./report-table"

/**
 * Puts a report or list on paper. It stands beside the app, and globals.css hides the app while
 * it is there. The browser's print window can also save it as a PDF.
 */
export function PrintedSheet() {
  const { sheet, done } = usePrintSheet()
  useEffect(() => {
    if (!sheet) return
    document.body.dataset.printing = "sheet"
    const finish = () => {
      delete document.body.dataset.printing
      done()
    }
    window.addEventListener("afterprint", finish, { once: true })
    // One frame later, so that the sheet is on the page before it is printed.
    const frame = requestAnimationFrame(() => window.print())
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("afterprint", finish)
      delete document.body.dataset.printing
    }
  }, [sheet, done])
  return sheet && createPortal(<Sheet {...sheet} />, document.body)
}

/** With more columns than this the paper is turned. */
const PORTRAIT_COLUMNS = 7

function Sheet({ title, about, tables, notes }: PrintSheet) {
  const { organisation } = useWorkspace()
  const isWide = tables.some((table) => table.columns.length > PORTRAIT_COLUMNS)
  return (
    <article
      className="hidden bg-white text-black print:block"
      data-print-sheet={isWide ? "wide" : ""}
    >
      <header className="mb-4 flex justify-between gap-8 border-b border-black pb-3">
        <div className="flex gap-3">
          {organisation.logo && (
            <OrganisationLogo organisation={organisation} className="size-12 border-0" />
          )}
          <div>
            <p className="text-xs">{organisation.name}</p>
            <h1 className="text-lg font-semibold">{title}</h1>
            <p className="text-xs">{about}</p>
          </div>
        </div>
        <p className="text-[10px]">Printed on {formatDate(todayInIndia())}</p>
      </header>
      {tables.map((table) => (
        <section key={table.title} className="mb-6">
          {tables.length > 1 && (
            <h2 className="mb-1 text-xs font-semibold">{table.title}</h2>
          )}
          <ReportTable table={table} />
        </section>
      ))}
      {notes.map((note) => (
        <p key={note} className="text-[10px]">
          {note}
        </p>
      ))}
    </article>
  )
}
