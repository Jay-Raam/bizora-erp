import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  OrganisationProfileDocument,
  OrganisationSettingsDocument,
  type OrganisationSettingsQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import type { OrganisationProfile } from "@/shared/organisation/profile.schema"

export type Organisation = OrganisationSettingsQuery["organisation"]
export type Branch = Organisation["branches"][number]

/** Everybody in the team sees the name and the branches of the organisation. */
export const useOrganisation = () =>
  useApi(OrganisationSettingsDocument, { at: useWorkspace().settings.at })

/** Tax numbers, contacts and directors, for people with that right. */
export function useProfile() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("organisation.view")
  const query = useApi(
    OrganisationProfileDocument,
    { at: settings.at },
    { enabled: allowed }
  )
  const shape = query.data?.organisationProfile
  return {
    allowed,
    // Nothing to wait for when they may not see it.
    isPending: allowed && query.isPending,
    error: query.error,
    refetch: query.refetch,
    data: shape && { ...shape, profile: shape.profile as OrganisationProfile },
  }
}
