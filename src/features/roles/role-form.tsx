"use client"

import { useState } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { SearchIcon } from "lucide-react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { BackLink } from "@/components/common/back-link"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SaveRoleDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import {
  roleSchema,
  type RoleFormValues,
  type RoleValues,
} from "@/shared/organisation/role.schema"
import {
  ACTIONS,
  isPermission,
  pageOf,
  startPagesFor,
  type PageKey,
  type Permission,
} from "@/shared/permissions"
import { groupsOf } from "./groups"
import type { RoleRow } from "./role-list"
import { RightsTable } from "./rights-table"
import { useRoles } from "./use-roles"

const HOME = "home"

/** A new role, a copy of one, or changes to one. */
export function RoleEditor({ id, copyOf }: { id?: string; copyOf?: string }) {
  const { canEverywhere } = useWorkspace()
  const roles = useRoles()
  if (!canEverywhere(id ? "role.edit" : "role.add")) return <NoAccess what="roles" />
  if (roles.isPending) return <Skeleton className="h-96" />
  if (roles.isError)
    return <LoadError error={roles.error} onRetry={() => roles.refetch()} />
  const wanted = id ?? copyOf
  const role = wanted ? roles.data.find((entry) => entry.id === wanted) : undefined
  if (wanted && !role)
    return <ListEmpty title="This role is not here" hint="It may have been deleted." />
  return <RoleForm key={wanted ?? "new"} id={id} from={role} />
}

function RoleForm({ id, from }: { id?: string; from?: RoleRow }) {
  const { settings, basePath } = useWorkspace()
  const refresh = useRefresh()
  const { goTo, isLeaving } = useGoTo()
  const list = `${basePath}/settings/roles`
  const form = useForm<RoleFormValues, unknown, RoleValues>({
    resolver: zodResolver(roleSchema),
    defaultValues: {
      name: from ? (id ? from.name : `${from.name} copy`) : "",
      description: from?.description ?? "",
      requiresMfa: from?.requiresMfa ?? false,
      startPage: from?.startPage ?? "",
      permissions: from?.permissions.filter(isPermission) ?? [],
    },
  })
  const { errors, isSubmitting } = form.formState
  const chosen = useWatch({ control: form.control, name: "permissions" }) as Permission[]

  function choose(next: Permission[]) {
    form.setValue("permissions", next, {
      shouldDirty: true,
      shouldValidate: !!errors.permissions,
    })
    const start = form.getValues("startPage")
    if (start && !startPagesFor(next).some((page) => page.path === start))
      form.setValue("startPage", "")
  }

  const submit = form.handleSubmit(async (values) => {
    try {
      const { saveRole } = await callApi(SaveRoleDocument, {
        at: settings.at,
        id: id ?? null,
        values,
      })
      toast.success(id ? "Role saved" : "Role created")
      await refresh()
      goTo(`${list}/${saveRole}`)
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-8">
      <div>
        <BackLink href={id ? `${list}/${id}` : list}>
          {id ? from!.name : "Roles"}
        </BackLink>
        <PageHeader
          title={id ? "Change role" : "New role"}
          description={
            id && from!.people > 0
              ? "Changes reach everyone with this role on their next click."
              : "Give it to people under Team, once it is saved."
          }
        />
      </div>
      <FieldGroup>
        <div className="grid gap-5 md:grid-cols-2">
          <TextField
            label="Name"
            registration={form.register("name")}
            error={errors.name}
          />
          <SelectField
            control={form.control}
            name="startPage"
            label="First page"
            hint="Where people with this role begin."
            emptyValue={HOME}
            options={[
              { value: HOME, label: "Home" },
              ...startPagesFor(chosen).map(({ path, label }) => ({ value: path, label })),
            ]}
          />
        </div>
        <TextField
          label="Description"
          registration={form.register("description")}
          error={errors.description}
        />
        <Controller
          control={form.control}
          name="requiresMfa"
          render={({ field }) => (
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="requires-mfa">Needs an authenticator app</FieldLabel>
                <FieldDescription>
                  For roles that touch money or salaries.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="requires-mfa"
                checked={field.value}
                onCheckedChange={field.onChange}
              />
            </Field>
          )}
        />
      </FieldGroup>
      <Rights chosen={chosen} onChange={choose} />
      <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t bg-background px-4 py-4 md:-mx-6 md:px-6">
        <FieldError>{errors.permissions?.message}</FieldError>
        <FieldError errors={[errors.root]} />
        <div className="flex gap-2">
          <SubmitButton size="default" pending={isSubmitting || isLeaving}>
            {id ? "Save changes" : "Create role"}
          </SubmitButton>
          <Button variant="ghost" asChild>
            <Link href={id ? `${list}/${id}` : list}>Cancel</Link>
          </Button>
        </div>
      </div>
    </form>
  )
}

const wordsOf = (page: PageKey) => {
  const { menu, label, actions } = pageOf(page)
  return [menu, label, ...ACTIONS.map((action) => actions[action] ?? "")]
    .join(" ")
    .toLowerCase()
}

/** A card for each menu shows how much is chosen there. The table below has the pages of one menu. */
function Rights({
  chosen,
  onChange,
}: {
  chosen: Permission[]
  onChange: (chosen: Permission[]) => void
}) {
  const [search, setSearch] = useState("")
  const words = search.trim().toLowerCase()
  const found = groupsOf((page) => wordsOf(page).includes(words))
  const [menu, setMenu] = useState(found[0]?.menu ?? "")
  // While searching, everything that fits is shown, whatever menu was open.
  const shown = words ? found : found.filter((group) => group.menu === menu)
  const countIn = (pages: PageKey[]) =>
    chosen.filter((right) => pages.some((page) => right.startsWith(`${page}.`))).length
  const matches = found.reduce((sum, group) => sum + group.pages.length, 0)

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Rights</h2>
        <p className="text-sm text-muted-foreground">
          Choose a menu, then tick what people may do on its pages.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <InputGroup className="w-full sm:w-80">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search pages and rights"
            placeholder="Menu, page or right"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </InputGroup>
        <p role="status" className="text-sm whitespace-nowrap text-muted-foreground">
          {words ? `${matches} found` : `${chosen.length} chosen`}
        </p>
      </div>
      {!words && (
        <ToggleGroup
          type="single"
          variant="outline"
          aria-label="Menu"
          className="w-full flex-wrap"
          value={menu}
          onValueChange={(value) => value && setMenu(value)}
        >
          {found.map((group) => {
            const count = countIn(group.pages)
            return (
              <ToggleGroupItem
                key={group.menu}
                value={group.menu}
                className="h-auto min-w-32 flex-col items-start gap-0.5 px-4 py-2.5"
              >
                <span className="font-semibold">{group.menu}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {count === 0
                    ? "No rights"
                    : `${count} ${count === 1 ? "right" : "rights"}`}
                </span>
              </ToggleGroupItem>
            )
          })}
        </ToggleGroup>
      )}
      {shown.length === 0 ? (
        <ListEmpty title="Nothing found" hint="Try another word." />
      ) : (
        <RightsTable groups={shown} chosen={chosen} onChange={onChange} />
      )}
    </section>
  )
}
