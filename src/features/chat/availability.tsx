import { ChevronDownIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SetAvailabilityDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import type { Availability } from "@/shared/chat/chat.schema"
import { formatClock } from "@/shared/moments"
import type { Person } from "./chat-device"

const WORDS: Record<Availability, string> = {
  "": "",
  available: "Available",
  busy: "Busy",
  meeting: "In a meeting",
  away: "Away",
}

/** "In a meeting until 4:00 pm". Empty when the person said nothing. */
export function describeAvailability({ availability, availableAgain }: Person): string {
  const words = WORDS[availability as Availability] ?? ""
  return words && availableAgain ? `${words} until ${formatClock(availableAgain)}` : words
}

const CHOICES: { label: string; availability: Availability; minutes: number | null }[] = [
  { label: "Available", availability: "available", minutes: null },
  { label: "Busy for 1 hour", availability: "busy", minutes: 60 },
  { label: "Busy for 4 hours", availability: "busy", minutes: 240 },
  { label: "In a meeting for 30 minutes", availability: "meeting", minutes: 30 },
  { label: "In a meeting for 1 hour", availability: "meeting", minutes: 60 },
  { label: "Away until I change it", availability: "away", minutes: null },
]

export function AvailabilityMenu({ me }: { me: Person }) {
  const { at } = useWorkspace().settings
  const change = useChange(SetAvailabilityDocument, "Saved")
  const now = describeAvailability(me)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className="w-full justify-between font-normal"
          disabled={change.isPending}
        >
          {now || "Tell the team if you are free"}
          <ChevronDownIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {CHOICES.map(({ label, availability, minutes }) => (
          <DropdownMenuItem
            key={label}
            onSelect={() => change.mutate({ at, availability, minutes })}
          >
            {label}
          </DropdownMenuItem>
        ))}
        {now && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => change.mutate({ at, availability: "", minutes: null })}
            >
              Show nothing
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
