import { ConfirmButton } from "@/components/common/confirm-button"
import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SwitchCommunityDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import type { Entry, Home, Me } from "./chat-device"
import { EntryRow } from "./chat-list"

/** Announcements of the company, and a group for each branch and department. */
export function CommunityList({
  home,
  me,
  chats,
  chosen,
}: {
  home: Home
  me: Me
  chats: Entry[]
  chosen: string | null
}) {
  const { at } = useWorkspace().settings
  const change = useChange(SwitchCommunityDocument, "Saved")
  if (!home.hasCommunity)
    return (
      <div className="flex flex-col items-start gap-3 p-4 text-sm">
        <h2 className="text-base font-medium">A place for the whole company</h2>
        <p className="text-muted-foreground">
          Announcements that everybody reads, and a group for each branch and department.
          Who is in them follows your team by itself.
        </p>
        {home.isOwner ? (
          <Button
            disabled={change.isPending}
            onClick={() => change.mutate({ at, on: true })}
          >
            Switch community on
          </Button>
        ) : (
          <p className="text-muted-foreground">
            The owner of your company switches it on.
          </p>
        )}
      </div>
    )
  const news = chats.filter((chat) => chat.kind === "channel")
  const places = chats.filter((chat) => chat.kind === "place")
  return (
    <nav aria-label="Community" className="min-h-0 flex-1 overflow-y-auto p-2">
      <ul>
        {news.map((chat) => (
          <li key={chat.id}>
            <EntryRow chat={chat} home={home} me={me} chosen={chosen} />
          </li>
        ))}
      </ul>
      {places.length > 0 && (
        <>
          <h2 className="px-2 pt-4 pb-1 text-xs font-medium text-muted-foreground">
            My branch and department
          </h2>
          <ul>
            {places.map((chat) => (
              <li key={chat.id}>
                <EntryRow chat={chat} home={home} me={me} chosen={chosen} />
              </li>
            ))}
          </ul>
        </>
      )}
      {home.isOwner && (
        <ConfirmButton
          className="mt-4 text-muted-foreground"
          label="Switch community off"
          title="Switch the community off?"
          description="Announcements and the groups of branches and departments go out of everybody's list. Switched on again, people see only what is new."
          confirmLabel="Switch off"
          disabled={change.isPending}
          onConfirm={() => change.mutate({ at, on: false })}
        />
      )}
    </nav>
  )
}
