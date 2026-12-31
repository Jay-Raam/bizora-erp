"use client"

import { useState } from "react"
import { CircleCheckBigIcon, UserRoundCheckIcon } from "lucide-react"
import { parseAsString, parseAsStringLiteral, useQueryState } from "nuqs"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { LoadError } from "@/components/common/load-error"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { OtherApprovalsDocument } from "@/graphql/generated/graphql"
import { useIsMobile } from "@/hooks/use-mobile"
import { useApi } from "@/lib/use-api"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/shared/money"
import { ApprovalDetail } from "./approval-detail"
import { ApprovalStatusBadge, kindLabel, TimeLeft } from "./approval-text"
import { StandInDialog } from "./stand-in-dialog"
import { useWaitingApprovals, type ApprovalRow } from "./use-approvals"

const TABS = {
  waiting: "Waiting for me",
  sent: "Sent by me",
  decided: "Completed",
  others: "Everything else",
} as const
type Tab = keyof typeof TABS
const TAB_KEYS = Object.keys(TABS) as Tab[]
const NOTHING: Record<Tab, string> = {
  waiting: "Nothing is waiting for you.",
  sent: "You have not sent anything for approval.",
  decided: "You have not approved or rejected anything yet.",
  others: "There are no other requests.",
}

export function ApprovalsScreen() {
  const { at } = useWorkspace()
  const isMobile = useIsMobile()
  const [chosenId, setChosenId] = useQueryState("request", parseAsString)
  const [showsStandIn, setShowsStandIn] = useState(false)
  const waiting = useWaitingApprovals()
  const [tab, setTab] = useQueryState(
    "tab",
    parseAsStringLiteral(TAB_KEYS).withDefault("waiting")
  )
  const list = useRemoteList<"asked" | "title">({ id: "asked", desc: true })
  const others = useApi(
    OtherApprovalsDocument,
    { at, ...list.variables, view: tab === "waiting" ? "others" : tab },
    { keepPrevious: true, enabled: tab !== "waiting" }
  )
  const page = others.data?.otherApprovals
  const nextCursor = page?.nextCursor
  const isLoading = tab === "waiting" ? waiting.isPending : others.isPending
  const rows = tab === "waiting" ? waiting.approvals : (page?.rows ?? [])
  const error = tab === "waiting" ? waiting.error : others.error

  // Wide screens always show a request beside the list. Phones open one on tap.
  const shownId = chosenId ?? (isMobile ? null : (rows[0]?.id ?? null))

  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader
        title="Approvals"
        description={
          waiting.approvals.length === 0
            ? "Nothing is waiting for you"
            : `${waiting.approvals.length} waiting for you, most urgent first`
        }
      >
        <Button variant="outline" onClick={() => setShowsStandIn(true)}>
          <UserRoundCheckIcon /> Stand-in
        </Button>
      </PageHeader>

      <Tabs
        className="flex-1"
        value={tab}
        onValueChange={(next) => {
          list.goToStart()
          void setChosenId(null)
          void setTab(next as Tab)
        }}
      >
        <TabsList className="max-w-full justify-start overflow-x-auto overflow-y-hidden">
          {TAB_KEYS.map((key) => (
            <TabsTrigger key={key} value={key}>
              {TABS[key]}
              {key === "waiting" && waiting.approvals.length > 0 && (
                <Badge>{waiting.approvals.length}</Badge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="mt-4 flex flex-1 flex-col gap-6">
          {isLoading && <Skeleton className="h-96" />}
          {error && (
            <LoadError
              error={error}
              onRetry={() => void Promise.all([waiting.refetch(), others.refetch()])}
            />
          )}
          {!isLoading && !error && rows.length === 0 && (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CircleCheckBigIcon />
                </EmptyMedia>
                <EmptyTitle>{NOTHING[tab]}</EmptyTitle>
                <EmptyDescription>
                  Requests appear once an approval rule covers them. Rules are in
                  Settings.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          {!isLoading && !error && (rows.length > 0 || chosenId) && (
            <div className="grid flex-1 items-start gap-8 lg:grid-cols-[22rem_minmax(0,1fr)]">
              <div className="flex flex-col gap-2">
                <RequestList
                  title={TABS[tab]}
                  approvals={rows}
                  selectedId={isMobile ? null : shownId}
                  onSelect={setChosenId}
                />
                {tab !== "waiting" && (
                  <div className="flex gap-2">
                    {list.pageIndex > 0 && (
                      <Button variant="outline" size="sm" onClick={list.goBack}>
                        Newer
                      </Button>
                    )}
                    {nextCursor && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => list.goNext(nextCursor)}
                      >
                        Older
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {!isMobile && shownId && (
                <div className="border-t pt-8 lg:min-h-full lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
                  <div className="max-w-2xl">
                    <ApprovalDetail id={shownId} />
                  </div>
                </div>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
      {isMobile && (
        <Drawer
          open={chosenId !== null}
          onOpenChange={(open) => !open && setChosenId(null)}
        >
          <DrawerContent>
            <DrawerTitle className="sr-only">Request</DrawerTitle>
            <DrawerDescription className="sr-only">
              Details and decision
            </DrawerDescription>
            <div className="overflow-y-auto p-4 pb-8">
              {chosenId && <ApprovalDetail id={chosenId} />}
            </div>
          </DrawerContent>
        </Drawer>
      )}
      {showsStandIn && <StandInDialog onClose={() => setShowsStandIn(false)} />}
    </div>
  )
}

function RequestList({
  title,
  approvals,
  selectedId,
  onSelect,
}: {
  title: string
  approvals: ApprovalRow[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { branch } = useWorkspace()
  if (approvals.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h2>
      <div className="flex flex-col gap-1">
        {approvals.map((approval) => (
          <Item key={approval.id} asChild>
            <Button
              variant="ghost"
              aria-current={approval.id === selectedId || undefined}
              className={cn(
                "h-auto flex-nowrap items-start text-left whitespace-normal",
                approval.id === selectedId && "bg-accent hover:bg-accent"
              )}
              onClick={() => onSelect(approval.id)}
            >
              <ItemContent className="min-w-0">
                <ItemTitle>{approval.title}</ItemTitle>
                <ItemDescription className="line-clamp-1">
                  {kindLabel(approval.kind)}, {approval.requestedBy}
                  {!branch && approval.branch && `, ${approval.branch}`}
                </ItemDescription>
              </ItemContent>
              <ItemContent className="items-end gap-1.5">
                <ItemTitle>
                  {approval.amount != null && formatMoney(approval.amount)}
                </ItemTitle>
                {approval.status === "waiting" && approval.dueAt && !approval.locked ? (
                  <TimeLeft dueAt={approval.dueAt} />
                ) : (
                  <ApprovalStatusBadge
                    status={approval.status}
                    locked={approval.locked}
                  />
                )}
              </ItemContent>
            </Button>
          </Item>
        ))}
      </div>
    </section>
  )
}
