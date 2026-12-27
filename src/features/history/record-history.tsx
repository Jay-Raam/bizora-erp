"use client"

import { DividedList } from "@/components/common/divided-list"
import { Item, ItemContent } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { RecordHistoryDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { historyRights } from "@/shared/permissions"
import { formatMoment } from "@/shared/moments"
import { WhatHappened } from "./what-happened"

/** The history of one record, for people who may see history. Others see nothing here. */
export function RecordHistory({
  entityType,
  entityId,
}: {
  entityType: string
  entityId: string
}) {
  const { at, can } = useWorkspace().settings
  const allowed = ["history.view" as const, ...historyRights(entityType)].some((right) =>
    can(right)
  )
  const history = useApi(
    RecordHistoryDocument,
    { at, entityType, entityId },
    { enabled: allowed }
  )
  if (!allowed || !history.data) return null

  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">History</h2>
      <DividedList>
        {history.data.history.rows.map((entry) => (
          <Item key={entry.id} className="px-1 py-3">
            <ItemContent>
              <WhatHappened entry={entry} />
              <p className="text-sm text-muted-foreground">
                {entry.person} ({entry.role}), {formatMoment(entry.at)}
              </p>
            </ItemContent>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}
