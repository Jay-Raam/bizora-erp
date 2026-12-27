import { useDeferredValue } from "react"
import type { ColumnVisibilityState, SortingState } from "@tanstack/react-table"
import { useTabState } from "@/lib/use-tab-state"

const PAGE_SIZE = 25

/**
 * Remembers the page, sort, search and hidden columns of a list that the API pages.
 * Spread `variables` into the query, and pass the whole thing to DataTable as `remote.list`.
 */
export function useRemoteList<SortField extends string>(initial: {
  id: SortField
  desc: boolean
}) {
  const [sorting, setSorting] = useTabState<SortingState>("sort", [initial])
  const [search, setSearch] = useTabState("search", "")
  const [columnVisibility, setColumnVisibility] = useTabState<ColumnVisibilityState>(
    "columns",
    {}
  )
  /** Where each visited page starts. The API gives the start of the next one. */
  const [starts, setStarts] = useTabState<(string | null)[]>("pages", [null])
  const sort = sorting[0] ?? initial

  return {
    sorting,
    columnVisibility,
    setColumnVisibility,
    search,
    pageSize: PAGE_SIZE,
    pageIndex: starts.length - 1,
    // A different order or search makes the old page starts meaningless.
    setSorting: (next: SortingState) => {
      setSorting(next.length > 0 ? next : [initial])
      setStarts([null])
    },
    setSearch: (text: string) => {
      setSearch(text)
      setStarts([null])
    },
    /** Call when a filter outside the list changes. */
    goToStart: () => setStarts([null]),
    goNext: (cursor: string) => setStarts([...starts, cursor]),
    goBack: () => setStarts(starts.slice(0, -1)),
    isVisible: (column: string) => columnVisibility[column] !== false,
    variables: {
      first: PAGE_SIZE,
      after: starts[starts.length - 1],
      search: useDeferredValue(search.trim()) || null,
      sort: { field: sort.id as SortField, descending: sort.desc },
    },
  }
}

export type RemoteList = ReturnType<typeof useRemoteList>
