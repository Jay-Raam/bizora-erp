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

/**
 * Pick one record by typing part of its name. Not for use inside a Dialog or Sheet: those stop
 * the mouse from reaching this list. Use Select there.
 */
export function SearchSelect<Option extends { id: string; name: string }>({
  id,
  options,
  value,
  onChange,
  detail,
  placeholder,
  emptyText,
  invalid,
}: {
  id: string
  options: readonly Option[]
  value: string
  onChange: (option: Option | null) => void
  /** Extra text on the right of each option, such as a state or stock level. */
  detail: (option: Option) => string
  placeholder: string
  emptyText: string
  invalid: boolean
}) {
  return (
    <Combobox
      items={options}
      value={options.find((option) => option.id === value) ?? null}
      itemToStringLabel={(option: Option) => option.name}
      onValueChange={onChange}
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
            <ComboboxTrigger aria-label="Show all options" />
          </InputGroupButton>
        </InputGroupAddon>
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        <ComboboxList>
          {(option: Option) => (
            <ComboboxItem key={option.id} value={option}>
              <span className="flex-1">{option.name}</span>
              <span className="text-muted-foreground">{detail(option)}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
