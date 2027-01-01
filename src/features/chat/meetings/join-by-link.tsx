import { useRouter } from "next/navigation"
import { useMutation } from "@tanstack/react-query"
import { CalendarIcon } from "lucide-react"
import { SubmitButton } from "@/components/common/submit-button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChatDocument,
  JoinMeetingDocument,
  MeetingInvitationDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { useChatLine } from "@/stores/chat-line"
import { describeTimes } from "./calendar"

/** Where the link of a meeting leads somebody who was not invited by name. */
export function JoinByLink({ chatId }: { chatId: string }) {
  const { basePath, settings } = useWorkspace()
  const { at } = settings
  const router = useRouter()
  const refresh = useRefresh()
  const query = useApi(MeetingInvitationDocument, { at, id: chatId })
  const tell = useChatLine((line) => line.tell)
  const join = useMutation({
    mutationFn: async () => {
      await callApi(JoinMeetingDocument, { at, id: chatId })
      // Only somebody who is in it can see who else is, and tell them.
      const { chat } = await callApi(ChatDocument, { at, id: chatId, before: null })
      tell({ type: "news", chat: chatId, to: chat.members.map(({ userId }) => userId) })
    },
    onSuccess: async () => {
      await refresh()
      router.replace(`${basePath}/chat?group=${chatId}`)
    },
  })
  const meeting = query.data?.meetingInvitation
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <CalendarIcon className="size-6 text-muted-foreground" />
      {query.isPending && <Skeleton className="h-16 w-60" />}
      {query.isError && (
        <p className="max-w-xs text-sm text-muted-foreground">
          This meeting is over, was cancelled, or is only for people who were invited.
        </p>
      )}
      {meeting && (
        <>
          <h2 className="text-lg font-semibold tracking-tight">{meeting.title}</h2>
          <p className="text-sm text-muted-foreground">{describeTimes(meeting)}</p>
          {meeting.host && (
            <p className="text-sm text-muted-foreground">Planned by {meeting.host}</p>
          )}
          <SubmitButton
            type="button"
            size="default"
            pending={join.isPending}
            onClick={() => join.mutate()}
          >
            Join meeting
          </SubmitButton>
          {join.isError && (
            <p className="text-sm text-destructive">{messageOf(join.error)}</p>
          )}
        </>
      )}
    </div>
  )
}
