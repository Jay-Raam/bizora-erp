import { useWorkspace } from "@/features/workspace/workspace-context"
import { PERMISSIONS, type Permission } from "@/shared/permissions"
import { NAVIGATION, type NavigationItem } from "./navigation"

/** The links that lead somewhere for this person. The pages and the API check the right again. */
export function useNavigation(): NavigationItem[] {
  const { can, canEverywhere, settings, branch, openBranches, isOwner } = useWorkspace()
  // In the view of every branch, a page is left out only when each of them leaves it out.
  const isHidden = (path: string) =>
    branch
      ? branch.hiddenMenus.includes(path)
      : openBranches.length > 0 &&
        openBranches.every((one) => one.hiddenMenus.includes(path))
  const shows = ({
    path,
    rights,
    forOwner,
  }: {
    path: string
    rights?: Permission[]
    forOwner?: true
  }) =>
    !isHidden(path) &&
    (!forOwner || isOwner) &&
    (!rights ||
      rights.some((right) => {
        if (PERMISSIONS[right].wholeOrganisation) return canEverywhere(right)
        return path.startsWith("/settings/") ? settings.can(right) : can(right)
      }))
  return NAVIGATION.filter(shows)
    .map((item) =>
      item.children ? { ...item, children: item.children.filter(shows) } : item
    )
    .filter((item) => item.children?.length !== 0)
}
