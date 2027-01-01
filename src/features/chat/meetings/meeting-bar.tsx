import { useState } from "react"
import { CalendarIcon, EllipsisVerticalIcon, LinkIcon, VideoIcon } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CancelMeetingDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { useChatLine } from "@/stores/chat-line"
import { useStartRoom } from "../calls/room-buttons"
import type { Entry, Home, InChat } from "../chat-device"
import { describeTimes, meetingLink, saveToCalendar } from "./calendar"
import { MeetingDialog } from "./meeting-form"

/** When the meeting is, and the way into its call. */
export function MeetingBar({
  entry,
  home,
  inChat,
  to,
  mayChange,
}: {
  entry: Entry
  home: Home
  inChat: InChat
  /** The others in the meeting. */
  to: string[]
  mayChange: boolean
}) {
  const { at } = useWorkspace().settings
  const meeting = home.meetings.find((one) => one.chatId === entry.id)
  const { room, isBusy, start } = useStartRoom(inChat, entry.name, to)
  const tell = useChatLine((line) => line.tell)
  const cancel = useChange(CancelMeetingDocument, "Meeting cancelled")
  const [dialog, setDialog] = useState<"change" | "cancel" | null>(null)
  if (!meeting) return null
  const link = meetingLink(at.organisation, entry.id)
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm">
      <p className="min-w-48 flex-1">
        {meeting.isCancelled ? "This meeting was cancelled." : describeTimes(meeting)}
      </p>
      {!meeting.isCancelled && (
        <>
          {!room && home.hasRooms && (
            <Button size="sm" disabled={isBusy} onClick={() => start(true)}>
              <VideoIcon /> Start
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-sm" aria-label="More for this meeting">
                <EllipsisVerticalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem
                onSelect={() =>
                  navigator.clipboard.writeText(link).then(
                    () => toast.success("Link copied"),
                    () => toast.error("Could not copy")
                  )
                }
              >
                <LinkIcon /> Copy link
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => saveToCalendar(entry.name, meeting, entry.id, link)}
              >
                <CalendarIcon /> Add to my calendar
              </DropdownMenuItem>
              {mayChange && (
                <>
                  <DropdownMenuItem onSelect={() => setDialog("change")}>
                    Change meeting
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setDialog("cancel")}
                  >
                    Cancel meeting
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      <MeetingDialog
        key={`${meeting.startsAt} ${entry.name}`}
        meeting={{ ...meeting, title: entry.name }}
        people={home.people.filter((person) => to.includes(person.id))}
        open={dialog === "change"}
        onClose={() => setDialog(null)}
      />
      <AlertDialog open={dialog === "cancel"} onOpenChange={() => setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel {entry.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Everybody who is invited is told. What was written in it stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                cancel.mutate(
                  { at, id: entry.id },
                  { onSuccess: () => tell({ type: "news", chat: entry.id, to }) }
                )
              }
            >
              Cancel meeting
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
