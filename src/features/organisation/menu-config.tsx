"use client"

import { useState } from "react"
import { NAVIGATION } from "@/components/shell/navigation"
import { DividedList } from "@/components/common/divided-list"
import { Field, FieldLabel } from "@/components/ui/field"
import { Item, ItemActions, ItemContent, ItemTitle } from "@/components/ui/item"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SetBranchMenusDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"

/** Home and the settings always stay, or nobody could bring a page back. */
const CHOICES = NAVIGATION.filter((item) => item.path !== "" && item.path !== "/settings")
const GROUPS = [
  ...CHOICES.flatMap(({ title, children }) =>
    children ? [{ title, pages: children }] : []
  ),
  { title: "Other", pages: CHOICES.filter((item) => !item.children) },
]

/** Which pages the menu of one branch shows. */
export function MenuConfig() {
  const { settings, openBranches } = useWorkspace()
  const [chosen, setChosen] = useState(openBranches[0]?.id ?? "")
  const change = useChange(SetBranchMenusDocument, "Menu saved")
  const branch = openBranches.find((one) => one.id === chosen) ?? openBranches[0]
  if (!branch) return null
  const hidden = branch.hiddenMenus

  const set = (path: string, shown: boolean) =>
    change.mutate({
      at: settings.at,
      id: branch.id,
      hidden: shown ? hidden.filter((one) => one !== path) : [...hidden, path],
    })

  return (
    <section className="flex max-w-xl flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Switch off what a branch does not use, to keep its menu short. This only tidies
        the menu. What people may do stays with their roles.
      </p>
      <Field>
        <FieldLabel htmlFor="menu-branch">Branch</FieldLabel>
        <Select value={branch.id} onValueChange={setChosen}>
          <SelectTrigger id="menu-branch" className="w-full bg-background">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {openBranches.map((one) => (
              <SelectItem key={one.id} value={one.id}>
                {one.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {GROUPS.map((group) => (
        <div key={group.title}>
          <h3 className="mb-1 font-medium">{group.title}</h3>
          <DividedList>
            {group.pages.map((page) => (
              <Item key={page.path} className="flex-nowrap px-1 py-2.5">
                <ItemContent>
                  <ItemTitle className="font-normal">{page.title}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Switch
                    aria-label={`${group.title}, ${page.title}, in ${branch.name}`}
                    checked={!hidden.includes(page.path)}
                    disabled={change.isPending}
                    onCheckedChange={(shown) => set(page.path, shown)}
                  />
                </ItemActions>
              </Item>
            ))}
          </DividedList>
        </div>
      ))}
    </section>
  )
}
