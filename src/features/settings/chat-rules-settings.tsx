"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { XIcon } from "lucide-react"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { openWith, type Me, type Opened, type Place } from "@/features/chat/chat-device"
import { describeOpened } from "@/features/chat/message-text"
import { openAdminKeys, useMyKeys } from "@/features/chat/my-keys"
import { useChatHome } from "@/features/chat/use-chat"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChatReportsDocument,
  ChatStopsDocument,
  ChatWordRulesDocument,
  FinishChatReportDocument,
  SaveChatWordRulesDocument,
  StopChatWritingDocument,
  type ChatReportsQuery,
  type ChatWordRulesQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { keyContext, openChatKey } from "@/shared/chat/crypto"
import { REPORT_REASON_TEXT, STOP_DAYS, type ReportReason } from "@/shared/chat/reports"
import { MOST_WORDS, readWord } from "@/shared/chat/words"
import { formatMoment } from "@/shared/moments"

/** Keeps the chat civil. Only for the owner. */
export function ChatRulesSettings() {
  const { isOwner } = useWorkspace()
  if (!isOwner) return <NoAccess what="the rules of the chat" />
  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <PageHeader
        title="Chat rules"
        description="Words that are not wanted in the chat, messages that were reported, and who may not write for a while."
      />
      <Reports />
      <Stops />
      <Words />
    </div>
  )
}

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h2 className="text-lg font-semibold tracking-tight">{children}</h2>
)

// ---------- Reported messages ----------

type Report = ChatReportsQuery["chatReports"][number]

/** Opened on this device, with the key that only the devices of the owner have. */
async function openReports(at: Place, me: Me, reports: Report[]) {
  const keys = await openAdminKeys(at, me)
  const opened = await Promise.all(
    reports.map(async (report): Promise<[string, Opened]> => {
      const { chatId, version, adminKeyId, adminSealed, makerSigningKey } = report
      const mine = keys.get(adminKeyId)
      if (!mine) return [report.messageId, { state: "closed" }]
      const context = keyContext(chatId, version, adminKeyId)
      return [
        report.messageId,
        await openChatKey(adminSealed, mine, makerSigningKey, context).then(
          (ready) => openWith(chatId, report, ready),
          () => ({ state: "broken" }) as const
        ),
      ]
    })
  )
  return Object.fromEntries(opened)
}

function Reports() {
  const { at } = useWorkspace().settings
  const home = useChatHome().data?.chatHome
  const me = useMyKeys(home).data
  const query = useApi(ChatReportsDocument, { at }, { refetchInterval: 60_000 })
  const reports = query.data?.chatReports
  const texts = useQuery({
    queryKey: [
      "reported messages opened",
      me?.keysId,
      me?.sets.size,
      reports?.map((report) => report.messageId),
    ],
    enabled: me !== undefined && reports !== undefined,
    queryFn: () => openReports(at, me!, reports!),
    networkMode: "always",
    placeholderData: (before) => before,
    gcTime: 0,
  }).data
  const finish = useChange(FinishChatReportDocument, "Done. Its text was erased.")
  return (
    <section className="flex flex-col gap-3">
      <Heading>Reported messages</Heading>
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.isPending && <Skeleton className="h-20" />}
      {reports?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing was reported. Anybody can report a message with the small arrow on it.
        </p>
      )}
      {reports && reports.length > 0 && (
        <DividedList>
          {reports.map((report) => (
            <Item key={report.messageId} className="items-start px-1 py-4">
              <ItemContent className="min-w-0">
                <ItemTitle className="flex-wrap">
                  {report.authorName}
                  {report.reasons.map((reason) => (
                    <Badge key={reason} variant="secondary">
                      {REPORT_REASON_TEXT[reason as ReportReason]}
                    </Badge>
                  ))}
                </ItemTitle>
                <p className="my-1 rounded-lg bg-muted px-3 py-2 text-sm break-words whitespace-pre-wrap">
                  {texts ? textOf(texts[report.messageId]) : "…"}
                </p>
                <ItemDescription className="line-clamp-none">
                  {formatMoment(report.sentAt)}
                  {report.chatName && `, in ${report.chatName}`}. Reported by{" "}
                  {report.reporters.join(", ")}.
                  {report.before > 0 &&
                    ` ${report.before} more of this person ${report.before === 1 ? "was" : "were"} reported before.`}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                {report.authorId !== home?.me?.id && (
                  <StopButton personId={report.authorId} name={report.authorName} />
                )}
                <Button
                  size="sm"
                  disabled={finish.isPending}
                  onClick={() => finish.mutate({ at, id: report.messageId })}
                >
                  Done
                </Button>
              </ItemActions>
            </Item>
          ))}
        </DividedList>
      )}
    </section>
  )
}

const textOf = (opened: Opened | undefined) =>
  opened?.state === "closed"
    ? "This device cannot open it. Use the device on which you first opened Bizora."
    : describeOpened(opened)

const daysText = (days: number) => (days === 1 ? "1 day" : `${days} days`)

function StopButton({ personId, name }: { personId: string; name: string }) {
  const { at } = useWorkspace().settings
  const stop = useChange(StopChatWritingDocument, `${name} can only read now`)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={stop.isPending}>
          Stop writing
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {STOP_DAYS.map((days) => (
          <DropdownMenuItem
            key={days}
            onSelect={() => stop.mutate({ at, personId, days })}
          >
            For {daysText(days)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Stops() {
  const { at } = useWorkspace().settings
  const stops = useApi(ChatStopsDocument, { at }).data?.chatStops ?? []
  const allow = useChange(StopChatWritingDocument, "This person can write again")
  if (stops.length === 0) return null
  return (
    <section className="flex flex-col gap-3">
      <Heading>May only read now</Heading>
      <DividedList>
        {stops.map(({ userId, name, until }) => (
          <Item key={userId} className="px-1 py-3">
            <ItemContent>
              <ItemTitle>{name}</ItemTitle>
              <ItemDescription>Until {formatMoment(until)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                variant="outline"
                size="sm"
                disabled={allow.isPending}
                onClick={() => allow.mutate({ at, personId: userId, days: null })}
              >
                Let write again
              </Button>
            </ItemActions>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}

// ---------- Unwanted words ----------

function Words() {
  const { at } = useWorkspace().settings
  const query = useApi(ChatWordRulesDocument, { at })
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Heading>Unwanted words</Heading>
        <p className="mt-1 text-sm text-muted-foreground">
          A message with one of them is not sent. Writing it as b.a.d or baaad does not
          help. Photos and voice notes cannot be checked.
        </p>
      </div>
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.isPending && <Skeleton className="h-40" />}
      {query.data && <WordList rules={query.data.chatWordRules} />}
    </section>
  )
}

function WordList({ rules }: { rules: ChatWordRulesQuery["chatWordRules"] }) {
  const { at } = useWorkspace().settings
  const save = useChange(SaveChatWordRulesDocument, "Saved")
  const [typed, setTyped] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const change = (values: Partial<typeof rules>) =>
    save.mutate({ at, rules: { ...rules, ...values } })
  const add = () => {
    const more = typed.split(",").filter((word) => word.trim() !== "")
    const wrong = more.find((word) => readWord(word) === "")
    if (more.length === 0) return setProblem("Write a word.")
    if (wrong !== undefined)
      return setProblem(`"${wrong.trim()}" cannot be used. A word has 2 to 40 letters.`)
    if (rules.words.length + more.length > MOST_WORDS)
      return setProblem(`The list can have ${MOST_WORDS} words at most.`)
    change({ words: [...rules.words, ...more.map(readWord)] })
    setTyped("")
  }
  return (
    <>
      <Field orientation="horizontal">
        <Switch
          id="words-on"
          checked={rules.isOn}
          disabled={save.isPending}
          onCheckedChange={(isOn) => change({ isOn })}
        />
        <div>
          <FieldLabel htmlFor="words-on">Check messages for unwanted words</FieldLabel>
          <FieldDescription>
            On the device of who writes, and again on the device of who reads.
          </FieldDescription>
        </div>
      </Field>
      {rules.isOn && (
        <>
          <Field orientation="horizontal">
            <Switch
              id="words-starter"
              checked={rules.usesStarter}
              disabled={save.isPending}
              onCheckedChange={(usesStarter) => change({ usesStarter })}
            />
            <div>
              <FieldLabel htmlFor="words-starter">Use the list of Bizora too</FieldLabel>
              <FieldDescription>
                Common bad words in English, Tamil, Tamil in English letters, and Hindi.
              </FieldDescription>
            </div>
          </Field>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              add()
            }}
          >
            <Field data-invalid={problem !== null}>
              <FieldLabel htmlFor="new-word">Your own words</FieldLabel>
              <div className="flex gap-2">
                <Input
                  id="new-word"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={500}
                  value={typed}
                  aria-invalid={problem !== null}
                  onChange={(event) => {
                    setTyped(event.target.value)
                    setProblem(null)
                  }}
                />
                <SubmitButton size="default" pending={save.isPending}>
                  Add
                </SubmitButton>
              </div>
              {problem ? (
                <FieldError>{problem}</FieldError>
              ) : (
                <FieldDescription>
                  Several with commas between them. A star at the end stands for any
                  ending: stupid* also means stupidity.
                </FieldDescription>
              )}
            </Field>
          </form>
          {rules.words.length > 0 && (
            <ul aria-label="Your own words" className="flex flex-wrap gap-2">
              {rules.words.map((word) => (
                <li
                  key={word}
                  className="flex items-center gap-1 rounded-lg bg-muted py-1 pr-1 pl-3 text-sm"
                >
                  {word}
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Take ${word} off the list`}
                    disabled={save.isPending}
                    onClick={() =>
                      change({ words: rules.words.filter((one) => one !== word) })
                    }
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  )
}
