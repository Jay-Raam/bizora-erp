import { useState } from "react"
import { SearchIcon } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { PersonAvatar } from "./chat-avatar"
import type { Person } from "./chat-device"

/** Only people who opened Bizora before can be chosen, because nobody could seal a key for the others. */
export function PeoplePicker({
  people,
  chosen,
  onChange,
}: {
  people: Person[]
  chosen: string[]
  onChange: (chosen: string[]) => void
}) {
  const [search, setSearch] = useState("")
  const ready = people.filter((person) => person.ready)
  const missing = people.length - ready.length
  const shown = ready.filter(({ name }) =>
    name.toLowerCase().includes(search.trim().toLowerCase())
  )
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">
        People{chosen.length > 0 && `, ${chosen.length} chosen`}
      </legend>
      {ready.length > 6 && (
        <InputGroup className="mb-2">
          <InputGroupInput
            type="search"
            aria-label="Search people to add"
            placeholder="Search people"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
        </InputGroup>
      )}
      <div className="max-h-60 overflow-y-auto rounded-lg border">
        {shown.map((person) => (
          <FieldLabel
            key={person.id}
            htmlFor={`pick-${person.id}`}
            className="flex cursor-pointer items-center gap-3 px-3 py-2 font-normal hover:bg-muted"
          >
            <Checkbox
              id={`pick-${person.id}`}
              checked={chosen.includes(person.id)}
              onCheckedChange={(on) =>
                onChange(
                  on === true
                    ? [...chosen, person.id]
                    : chosen.filter((id) => id !== person.id)
                )
              }
            />
            <PersonAvatar person={person} className="size-8" />
            <span className="min-w-0">
              <span className="block truncate">{person.name}</span>
              <PlaceOf person={person} />
            </span>
          </FieldLabel>
        ))}
        {shown.length === 0 && (
          <p className="px-3 py-4 text-center text-sm text-muted-foreground">
            {search ? "Nobody with that name." : "Nobody to add yet."}
          </p>
        )}
      </div>
      {missing > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          {missing === 1 ? "One person has" : `${missing} people have`} not opened Bizora
          yet, so they are not in this list.
        </p>
      )}
    </fieldset>
  )
}

/** Job and branch in one line. Empty for people without an employee record. */
export function PlaceOf({ person }: { person: Person }) {
  const place = [person.job, person.branch].filter(Boolean).join(", ")
  return place ? (
    <span className="block truncate text-xs text-muted-foreground">{place}</span>
  ) : null
}
