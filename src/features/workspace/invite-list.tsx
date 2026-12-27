"use client"

import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { AcceptInviteDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { openFresh } from "@/lib/open-fresh"

type Invite = {
  id: string
  organisation: string
  role: string
  branch: string | null
  invitedBy: string
}

export function InviteList({ invites }: { invites: Invite[] }) {
  const accept = useMutation({
    mutationFn: (id: string) => callApi(AcceptInviteDocument, { id }),
    onSuccess: ({ acceptInvite: slug }) => openFresh(`/organisations/${slug}`),
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <section className="flex flex-col gap-2" aria-label="Invites">
      {invites.map((invite) => (
        <Item key={invite.id} className="border-primary/40 bg-background">
          <ItemContent>
            <ItemTitle className="text-base">{invite.organisation}</ItemTitle>
            <ItemDescription>
              {invite.invitedBy} invited you as {invite.role},{" "}
              {invite.branch ?? "all branches"}
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <SubmitButton
              type="button"
              size="default"
              pending={accept.isPending && accept.variables === invite.id}
              onClick={() => accept.mutate(invite.id)}
            >
              Join
            </SubmitButton>
          </ItemActions>
        </Item>
      ))}
    </section>
  )
}
