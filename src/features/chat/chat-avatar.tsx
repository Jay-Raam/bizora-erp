import {
  Building2Icon,
  CalendarIcon,
  MegaphoneIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"
import { cn } from "cn"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useWorkspace } from "@/features/workspace/workspace-context"
import type { Person } from "./chat-device"
import { useIsOnline } from "./use-chat"

/** The photo of a person, or their initials. The green dot says that they have the app open. */
export function PersonAvatar({
  person,
  name = person?.name ?? "Someone who left",
  className,
}: {
  person: Person | null | undefined
  name?: string
  className?: string
}) {
  const { at } = useWorkspace().settings
  const online = useIsOnline(person)
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()
  return (
    <Avatar size={className ? "default" : "lg"} className={cn("text-sm", className)}>
      {person?.photo && (
        <AvatarImage
          alt=""
          src={`/api/chat/photo?organisation=${encodeURIComponent(at.organisation)}&person=${person.id}&version=${person.photo}`}
        />
      )}
      <AvatarFallback className="bg-secondary [font-size:inherit] text-secondary-foreground">
        {initials}
      </AvatarFallback>
      {online && (
        <span
          role="img"
          aria-label="Online"
          className="absolute right-0 bottom-0 z-10 size-3 rounded-full bg-primary ring-2 ring-card"
        />
      )}
    </Avatar>
  )
}

const GROUP_ICONS: Record<string, LucideIcon> = {
  channel: MegaphoneIcon,
  meeting: CalendarIcon,
  place: Building2Icon,
}

export function GroupAvatar({
  kind = "group",
  className,
}: {
  kind?: string
  className?: string
}) {
  const Icon = GROUP_ICONS[kind] ?? UsersIcon
  return (
    <Avatar size={className ? "default" : "lg"} className={cn("text-sm", className)}>
      <AvatarFallback className="bg-secondary text-secondary-foreground">
        <Icon className="size-1/2" />
      </AvatarFallback>
    </Avatar>
  )
}
