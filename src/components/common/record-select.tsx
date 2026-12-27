"use client"

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox"
import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group"

type Named = { id: string; name: string }

/**
 * Pick one record out of many. The API searches, so a list of 50,000 items works too.
 * Not for use inside a Dialog or Sheet: those stop the mouse from reaching this list.
 */
export function RecordSelect<Row extends Named>({
  id,
  value,
  rows,
  loading,
  onSearch,
  onChange,
  detail,
  placeholder,
  emptyText,
  invalid,
}: {
  id: string
  value: Named | null
  /** What the API found for the typed text. */
  rows: Row[]
  loading: boolean
  onSearch: (text: string) => void
  onChange: (row: Row | null) => void
  /** Extra text on the right of each row, such as a state or stock level. */
  detail: (row: Row) => string
  placeholder: string
  emptyText: string
  invalid: boolean
}) {
  return (
    <Combobox
      items={rows}
      filter={null}
      value={value as Row | null}
      itemToStringLabel={(row: Row) => row.name}
      isItemEqualToValue={(row: Row, other: Row) => row.id === other.id}
      onValueChange={onChange}
      onInputValueChange={(text, { reason }) => {
        if (reason === "input-change" || reason === "input-clear") onSearch(text)
      }}
      onOpenChange={(open, { reason }) => {
        // Typing opens the list too, and then the typed text must stay the search.
        if (open && reason !== "input-change") onSearch("")
      }}
    >
      <ComboboxInput
        id={id}
        placeholder={placeholder}
        aria-invalid={invalid}
        showTrigger={false}
        className="w-full"
      >
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" asChild>
            <ComboboxTrigger aria-label="Show options" />
          </InputGroupButton>
        </InputGroupAddon>
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>{loading ? "Searching" : emptyText}</ComboboxEmpty>
        <ComboboxList>
          {(row: Row) => (
            <ComboboxItem key={row.id} value={row}>
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              <span className="text-muted-foreground">{detail(row)}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
