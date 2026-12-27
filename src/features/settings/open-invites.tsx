"use client"

import { useQuery } from "@tanstack/react-query"
import { DividedList } from "@/components/common/divided-list"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CancelInviteDocument, OpenInvitesDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useChange } from "@/lib/use-change"
import { formatMoment } from "@/shared/moments"

export function OpenInvites() {
  const { at } = useWorkspace().settings
  const invites = useQuery({
    queryKey: ["open-invites", at],
    queryFn: () => callApi(OpenInvitesDocument, { at }),
  })
  const cancel = useChange(CancelInviteDocument, "Invite cancelled")
  const open = invites.data?.openInvites ?? []
  if (open.length === 0) return null

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">Waiting to join</h2>
      <DividedList>
        {open.map((invite) => (
          <Item key={invite.id} className="px-1 py-3">
            <ItemContent className="min-w-0">
              <ItemTitle>{invite.email}</ItemTitle>
              <ItemDescription>
                {invite.role}, {invite.branch ?? "all branches"}. Open until{" "}
                {formatMoment(invite.expiresAt)}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                variant="ghost"
                size="sm"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate({ at, id: invite.id })}
              >
                Cancel invite
              </Button>
            </ItemActions>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}
