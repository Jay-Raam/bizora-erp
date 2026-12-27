import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ApprovalsWaitingDocument,
  type ApprovalsWaitingQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"

export type ApprovalRow = ApprovalsWaitingQuery["approvalsWaitingForMe"][number]

const EVERY_MINUTE = 60_000

/** Requests this person can decide now, the most urgent first. Asks again every minute. */
export function useWaitingApprovals() {
  const { at } = useWorkspace()
  const query = useApi(
    ApprovalsWaitingDocument,
    { at },
    { refetchInterval: EVERY_MINUTE }
  )
  return { ...query, approvals: query.data?.approvalsWaitingForMe ?? [] }
}
