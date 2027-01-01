import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ChangeMeetingDocument, PlanMeetingDocument } from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { MEETING_MINUTES, meetingPeople, meetingSchema } from "@/shared/chat/chat.schema"
import { todayInIndia } from "@/shared/dates"
import { dayOf } from "@/shared/moments"
import { useChatLine } from "@/stores/chat-line"
import type { Home, Person } from "../chat-device"
import { PeoplePicker } from "../people-picker"

type Meeting = Home["meetings"][number]
type Props = {
  /** Left out for a new one. */
  meeting?: Meeting & { title: string }
  /** To invite to a new one, or to tell of a change. */
  people: Person[]
  open: boolean
  onClose: () => void
}

export function MeetingDialog({ open, onClose, ...form }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{form.meeting ? "Change meeting" : "New meeting"}</DialogTitle>
          <DialogDescription>
            Its call and chat are end-to-end encrypted. Its title and time are not,
            because reminders need them.
          </DialogDescription>
        </DialogHeader>
        <MeetingForm {...form} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

const INDIA = "+05:30"
/** "16:30" in India. */
const clockOf = (at: number) =>
  new Date(at + 5.5 * 60 * 60_000).toISOString().slice(11, 16)
/** The next half hour that leaves some time to come. */
const nextHalfHour = () => {
  const half = 30 * 60_000
  return Math.ceil((Date.now() + 10 * 60_000) / half) * half
}

function MeetingForm({ meeting, people, onClose }: Omit<Props, "open">) {
  const { basePath, settings } = useWorkspace()
  const { at } = settings
  const router = useRouter()
  const refresh = useRefresh()
  const tell = useChatLine((line) => line.tell)
  const [start] = useState(() =>
    meeting ? Date.parse(meeting.startsAt) : nextHalfHour()
  )
  const [title, setTitle] = useState(meeting?.title ?? "")
  const [day, setDay] = useState(() => dayOf(new Date(start).toISOString()))
  const [time, setTime] = useState(() => clockOf(start))
  const [minutes, setMinutes] = useState(meeting?.minutes ?? 30)
  const [isOpen, setIsOpen] = useState(meeting?.isOpen ?? true)
  const [chosen, setChosen] = useState<string[]>([])
  const save = useMutation({
    mutationFn: async () => {
      const startsAt = new Date(`${day}T${time}:00${INDIA}`)
      const checked = meetingSchema.safeParse({ title, startsAt, minutes, isOpen })
      if (!checked.success) {
        const [{ message, path }] = checked.error.issues
        throw new ApiError(message, "INVALID", String(path[0]))
      }
      const values = { ...checked.data, startsAt: startsAt.toISOString() }
      if (meeting) {
        await callApi(ChangeMeetingDocument, { at, id: meeting.chatId, values })
        return meeting.chatId
      }
      if (!meetingPeople(isOpen).safeParse(chosen).success)
        throw new ApiError(
          "Choose somebody, or let people join with the link.",
          "INVALID",
          "people"
        )
      const { planMeeting } = await callApi(PlanMeetingDocument, {
        at,
        values,
        people: chosen,
      })
      return planMeeting
    },
    onSuccess: async (chatId) => {
      const to = meeting ? people.map((person) => person.id) : chosen
      tell({ type: "news", chat: chatId, to })
      toast.success(meeting ? "Meeting changed" : "Meeting planned")
      onClose()
      await refresh()
      router.push(`${basePath}/chat?group=${chatId}`)
    },
  })
  const field = save.error instanceof ApiError ? save.error.field : undefined
  const problem = (name: string) =>
    save.isError && field === name && <FieldError>{messageOf(save.error)}</FieldError>
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      <Field data-invalid={field === "title"}>
        <FieldLabel htmlFor="meeting-title">What is it about?</FieldLabel>
        <Input
          id="meeting-title"
          maxLength={60}
          value={title}
          aria-invalid={field === "title"}
          onChange={(event) => setTitle(event.target.value)}
        />
        {problem("title")}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field data-invalid={field === "startsAt"}>
          <FieldLabel htmlFor="meeting-day">Day</FieldLabel>
          <Input
            id="meeting-day"
            type="date"
            min={todayInIndia()}
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </Field>
        <Field data-invalid={field === "startsAt"}>
          <FieldLabel htmlFor="meeting-time">Time</FieldLabel>
          <Input
            id="meeting-time"
            type="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </Field>
        <Field className="col-span-2">
          <FieldLabel htmlFor="meeting-minutes">How long</FieldLabel>
          <Select
            value={String(minutes)}
            onValueChange={(value) => setMinutes(Number(value))}
          >
            <SelectTrigger id="meeting-minutes" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MEETING_MINUTES.map((one) => (
                <SelectItem key={one} value={String(one)}>
                  {one} minutes
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      {problem("startsAt")}
      <Field orientation="horizontal">
        <Switch id="meeting-open" checked={isOpen} onCheckedChange={setIsOpen} />
        <div>
          <FieldLabel htmlFor="meeting-open">Anybody with the link can join</FieldLabel>
          <FieldDescription>
            Only people of your company, with a chat PIN.
          </FieldDescription>
        </div>
      </Field>
      {!meeting && <PeoplePicker people={people} chosen={chosen} onChange={setChosen} />}
      {problem("people")}
      {save.isError && !["title", "startsAt", "people"].includes(field ?? "") && (
        <FieldError>{messageOf(save.error)}</FieldError>
      )}
      <DialogFooter>
        <SubmitButton size="default" pending={save.isPending}>
          {meeting ? "Save changes" : "Plan meeting"}
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}
