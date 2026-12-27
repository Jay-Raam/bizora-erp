"use client"

import { useState } from "react"
import {
  FlexRender,
  useTable,
  type ColumnDef,
  type ColumnVisibilityState,
  type RowData,
  type SortingState,
} from "@tanstack/react-table"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns3Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { MOST_COUNTED } from "@/shared/app"
import type { ColumnType } from "@/shared/reports/report"
import { listFeatures, type ListFeatures } from "./table-features"
import { ListExport, type LoadPage } from "./list-export"
import type { RemoteList } from "./use-remote-list"

/** For lists the API sorts and pages. `rows` then holds only the page being shown. */
type Remote = {
  list: Omit<RemoteList, "variables">
  total: number
  nextCursor: string | null
  loading: boolean
  /** The name of the file, and how to load any page, for taking the whole list out. */
  file?: { name: string; load: LoadPage<unknown> }
}

/** `label` names the column in the Columns menu. `align` keeps money lined up on the right. */
export type ListColumn<Row extends RowData> = ColumnDef<ListFeatures, Row> & {
  id: string
  label: string
  align?: "right"
  /** What the value is in a file. Text when left out. */
  type?: ColumnType
  /** The words shown for a value that is a code, such as a status. */
  words?: (row: Row) => string
}

/**
 * The standard list: a table on wide screens, a compact list on phones.
 * Search and filters belong to the screen, which passes them as `toolbar`.
 */
export function DataTable<Row extends { id: string }>({
  rows,
  columns,
  initialSorting = [],
  pageSize: localPageSize = 12,
  remote,
  toolbar,
  empty,
  onOpen,
  renderCompact,
}: {
  rows: Row[]
  columns: ListColumn<Row>[]
  /** For local lists only. */
  initialSorting?: SortingState
  pageSize?: number
  remote?: Remote
  toolbar: React.ReactNode
  empty: React.ReactNode
  onOpen?: (row: Row) => void
  renderCompact: (row: Row) => React.ReactNode
}) {
  const local = useLocalList(initialSorting)
  const { sorting, setSorting, columnVisibility, setColumnVisibility } =
    remote?.list ?? local

  const total = remote?.total ?? rows.length
  const pageSize = remote?.list.pageSize ?? localPageSize
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  // A search can leave fewer pages than the one being viewed.
  const pageIndex = remote?.list.pageIndex ?? Math.min(local.pageIndex, pageCount - 1)
  const hasNext = remote ? remote.nextCursor !== null : pageIndex < pageCount - 1

  function goNext() {
    if (!remote) local.setPageIndex(pageIndex + 1)
    else if (remote.nextCursor) remote.list.goNext(remote.nextCursor)
  }
  function goBack() {
    if (remote) remote.list.goBack()
    else local.setPageIndex(pageIndex - 1)
  }

  const table = useTable({
    features: listFeatures,
    data: rows,
    columns: columns as ColumnDef<ListFeatures, Row>[],
    getRowId: (row) => row.id,
    state: { sorting, columnVisibility, pagination: { pageIndex, pageSize } },
    onSortingChange: (change) =>
      setSorting(typeof change === "function" ? change(sorting) : change),
    onColumnVisibilityChange: (change) =>
      setColumnVisibility(
        typeof change === "function" ? change(columnVisibility) : change
      ),
    manualSorting: remote !== undefined,
    manualPagination: remote !== undefined,
    pageCount,
    autoResetPageIndex: false,
  })

  const visibleRows = table.getRowModel().rows
  const alignment = new Map(columns.map((column) => [column.id, column.align]))
  const firstRow = pageIndex * pageSize + 1

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {toolbar}
        {/* These two stay side by side when there is no room for everything in one row. */}
        <div className="flex items-center gap-2 empty:hidden max-md:contents">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="hidden md:inline-flex">
                <Columns3Icon /> Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {table
                .getAllLeafColumns()
                .filter((column) => column.getCanHide())
                .map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    checked={column.getIsVisible()}
                    onCheckedChange={(checked) => column.toggleVisibility(checked)}
                    onSelect={(event) => event.preventDefault()}
                  >
                    {columns.find((entry) => entry.id === column.id)?.label}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {remote?.file && (
            <ListExport
              name={remote.file.name}
              load={remote.file.load as LoadPage<Row>}
              columns={columns.filter((column) => columnVisibility[column.id] !== false)}
            />
          )}
        </div>
      </div>

      {remote?.loading ? (
        <div className="flex flex-col gap-3 py-2" aria-label="Loading" role="status">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-10" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        empty
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((group) => (
                  <TableRow key={group.id} className="hover:bg-transparent">
                    {group.headers.map((header) => {
                      const direction = header.column.getIsSorted()
                      const right = alignment.get(header.column.id) === "right"
                      return (
                        <TableHead
                          key={header.id}
                          aria-sort={
                            direction
                              ? direction === "asc"
                                ? "ascending"
                                : "descending"
                              : undefined
                          }
                          className={cn(right && "text-right")}
                        >
                          {header.column.getCanSort() ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className={cn(
                                "px-2 text-muted-foreground",
                                right ? "-mr-2" : "-ml-2"
                              )}
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <FlexRender header={header} />
                              {direction === "asc" && <ArrowUpIcon />}
                              {direction === "desc" && <ArrowDownIcon />}
                            </Button>
                          ) : (
                            <span className="text-[0.8rem] text-muted-foreground">
                              <FlexRender header={header} />
                            </span>
                          )}
                        </TableHead>
                      )
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {visibleRows.map((row) => (
                  <TableRow
                    key={row.id}
                    className={cn(onOpen && "cursor-pointer")}
                    onClick={() => onOpen?.(row.original)}
                  >
                    {row.getVisibleCells().map((cell, index) => (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          "py-3",
                          // Long names take a second line before the table gets too wide.
                          index === 0 && "min-w-36 whitespace-normal",
                          alignment.get(cell.column.id) === "right" && "text-right"
                        )}
                      >
                        <FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="divide-y border-y md:hidden">
            {visibleRows.map((row) => (
              <div key={row.id}>{renderCompact(row.original)}</div>
            ))}
          </div>

          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <p>
              {firstRow} to{" "}
              {remote
                ? firstRow + rows.length - 1
                : Math.min(firstRow + pageSize - 1, total)}{" "}
              of{" "}
              {total > MOST_COUNTED
                ? `over ${MOST_COUNTED.toLocaleString("en-IN")}`
                : total}
            </p>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous page"
                disabled={pageIndex === 0}
                onClick={goBack}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next page"
                disabled={!hasNext}
                onClick={goNext}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function useLocalList(initialSorting: SortingState) {
  const [sorting, setSorting] = useState(initialSorting)
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({})
  const [pageIndex, setPageIndex] = useState(0)
  return {
    sorting,
    setSorting,
    columnVisibility,
    setColumnVisibility,
    pageIndex,
    setPageIndex,
  }
}
