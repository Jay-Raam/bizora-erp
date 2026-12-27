"use client"

import { CheckIcon, MinusIcon } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  ACTION_LABELS,
  ACTIONS,
  PAGES,
  PERMISSIONS,
  rightFor,
  type Action,
  type PageKey,
  type Permission,
} from "@/shared/permissions"

export type RightsGroup = { menu: string; pages: PageKey[] }

/** Changes some rights at once. "View" goes along with everything else, as the server wants it. */
export function changeRights(
  chosen: Permission[],
  rights: Permission[],
  on: boolean
): Permission[] {
  const next = new Set(chosen)
  for (const right of rights) {
    const { page, action } = PERMISSIONS[right]
    const view = rightFor(page, "view")
    if (on) {
      next.add(right)
      if (view) next.add(view)
    } else {
      next.delete(right)
      if (action === "view")
        for (const other of ACTIONS) {
          const dependent = rightFor(page, other)
          if (dependent) next.delete(dependent)
        }
    }
  }
  return [...next]
}

/**
 * Pages down, actions across. With `onChange` it has boxes to tick, without it only shows what a
 * role can do. A dash means that a page has no such action.
 */
export function RightsTable({
  groups,
  chosen,
  onChange,
}: {
  groups: RightsGroup[]
  chosen: Permission[]
  onChange?: (chosen: Permission[]) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="min-w-40">Page</TableHead>
          {ACTIONS.map((action) => (
            <TableHead key={action} className="w-20 text-center">
              {ACTION_LABELS[action]}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map(({ menu, pages }) => (
          <GroupRows
            key={menu}
            menu={menu}
            pages={pages}
            chosen={chosen}
            onChange={onChange}
          />
        ))}
      </TableBody>
    </Table>
  )
}

function GroupRows({
  menu,
  pages,
  chosen,
  onChange,
}: RightsGroup & {
  chosen: Permission[]
  onChange?: (chosen: Permission[]) => void
}) {
  const rightsOf = (action: Action) =>
    pages.flatMap((page) => rightFor(page, action) ?? [])
  return (
    <>
      <TableRow className="bg-muted/50 hover:bg-muted/50">
        <TableCell className="font-semibold">{menu}</TableCell>
        {ACTIONS.map((action) => {
          const rights = rightsOf(action)
          const count = rights.filter((right) => chosen.includes(right)).length
          return (
            <TableCell key={action} className="text-center">
              {onChange && rights.length > 0 && (
                <Checkbox
                  aria-label={`${ACTION_LABELS[action]}, everything in ${menu}`}
                  checked={
                    count === 0 ? false : count === rights.length ? true : "indeterminate"
                  }
                  onCheckedChange={(checked) =>
                    onChange(changeRights(chosen, rights, checked === true))
                  }
                />
              )}
            </TableCell>
          )
        })}
      </TableRow>
      {pages.map((page) => (
        <TableRow key={page}>
          <TableCell className="whitespace-normal">{PAGES[page].label}</TableCell>
          {ACTIONS.map((action) => {
            const right = rightFor(page, action)
            return (
              <TableCell key={action} className="text-center">
                {right ? (
                  <Right right={right} chosen={chosen} onChange={onChange} />
                ) : (
                  <span aria-hidden className="text-muted-foreground">
                    –
                  </span>
                )}
              </TableCell>
            )
          })}
        </TableRow>
      ))}
    </>
  )
}

function Right({
  right,
  chosen,
  onChange,
}: {
  right: Permission
  chosen: Permission[]
  onChange?: (chosen: Permission[]) => void
}) {
  const { label } = PERMISSIONS[right]
  const isOn = chosen.includes(right)
  if (onChange)
    return (
      <Checkbox
        aria-label={label}
        title={label}
        checked={isOn}
        onCheckedChange={(checked) =>
          onChange(changeRights(chosen, [right], checked === true))
        }
      />
    )
  const Icon = isOn ? CheckIcon : MinusIcon
  return (
    <span title={label}>
      <Icon
        aria-hidden
        className={isOn ? "mx-auto size-4 text-primary" : "mx-auto size-4 opacity-20"}
      />
      <span className="sr-only">{`${label}: ${isOn ? "yes" : "no"}`}</span>
    </span>
  )
}
