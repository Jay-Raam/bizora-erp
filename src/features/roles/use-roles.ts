import { useQuery } from "@tanstack/react-query"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { RolesDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"

export function useRoles() {
  const { at, can } = useWorkspace().settings
  return useQuery({
    queryKey: ["roles", at],
    queryFn: () => callApi(RolesDocument, { at }),
    enabled: can("role.view") || can("team.add") || can("team.edit"),
    select: (data) => data.roles,
  })
}
