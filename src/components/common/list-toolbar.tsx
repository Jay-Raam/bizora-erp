import { SearchIcon } from "lucide-react"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ViewTab } from "@/components/common/view-tab"
import { Tabs, TabsList } from "@/components/ui/tabs"

/** The views and the search box above a list. */
export function ListToolbar<View extends string>({
  views,
  view,
  onView,
  search,
  onSearch,
  searchLabel,
  placeholder,
}: {
  views?: { value: View; label: string }[]
  view?: View
  onView?: (view: View) => void
  search: string
  onSearch: (text: string) => void
  searchLabel: string
  placeholder: string
}) {
  return (
    <>
      {views && (
        <Tabs
          value={view}
          onValueChange={(value) => onView?.(value as View)}
          className="-mx-4 no-scrollbar max-w-[100vw] overflow-x-auto overflow-y-hidden px-4 md:mx-0 md:px-0"
        >
          <TabsList>
            {views.map((option) => (
              <ViewTab key={option.value} value={option.value}>
                {option.label}
              </ViewTab>
            ))}
          </TabsList>
        </Tabs>
      )}
      <InputGroup className="w-full md:ml-auto md:w-64">
        <InputGroupInput
          type="search"
          aria-label={searchLabel}
          placeholder={placeholder}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
        />
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
      </InputGroup>
    </>
  )
}
