"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { PlusIcon } from "lucide-react"
import { FormProvider, useForm } from "react-hook-form"
import { toast } from "sonner"
import type { z } from "zod"
import { ConfirmButton } from "@/components/common/confirm-button"
import { ContextField } from "@/components/common/context-field"
import { DividedList } from "@/components/common/divided-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PlacesDocument,
  SavePlaceDocument,
  SetPlaceClosedDocument,
  type PlacesQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { STATES } from "@/shared/india"
import {
  addressLines,
  EMPTY_PROFILE,
  placeSchema,
  type Address,
  type PlaceKind,
} from "@/shared/organisation/profile.schema"
import { AddressFields } from "./address-fields"

type Place = PlacesQuery["places"][number]

const WORDS = {
  unit: {
    one: "unit",
    add: "Add unit",
    empty: "No units yet",
    hint: "A unit is a part of a branch with its own address, such as a workshop or a store. Orders can be shipped there.",
  },
  location: {
    one: "work location",
    add: "Add location",
    empty: "No work locations yet",
    hint: "Where employees work when it is not the branch itself, such as a client's site.",
  },
} as const

const NONE = "none"

const write = (address: Address) =>
  addressLines(
    address,
    STATES.find((state) => state.code === address.stateCode)?.name ?? ""
  ).join(", ")

/** Units of the branches, or work locations. */
export function PlacesList({
  kind,
  divisionTypes,
}: {
  kind: PlaceKind
  divisionTypes: string[]
}) {
  const { settings, canEverywhere } = useWorkspace()
  const { at } = settings
  const places = useApi(PlacesDocument, { at, kind })
  const setClosed = useChange(SetPlaceClosedDocument, "Saved")
  const [editing, setEditing] = useState<Place | "new" | null>(null)
  const words = WORDS[kind]
  if (places.isPending) return <Skeleton className="h-40" />
  if (places.isError)
    return <LoadError error={places.error} onRetry={() => places.refetch()} />
  const rows = places.data.places

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">{words.hint}</p>
        {canEverywhere("branch.add") && (
          <Button variant="outline" onClick={() => setEditing("new")}>
            <PlusIcon /> {words.add}
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <ListEmpty title={words.empty} hint="Add the first one when you need it." />
      ) : (
        <DividedList>
          {rows.map((place) => (
            <Item key={place.id} className="px-1 py-3">
              <ItemContent className="min-w-0">
                <ItemTitle>
                  {place.name}
                  {place.division && <Badge variant="secondary">{place.division}</Badge>}
                  {place.closed && <Badge variant="outline">Closed</Badge>}
                </ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {[
                    place.branch,
                    write(place.address as Address),
                    place.phone,
                    place.email,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                {canEverywhere("branch.edit") && !place.closed && (
                  <Button variant="ghost" size="sm" onClick={() => setEditing(place)}>
                    Edit
                  </Button>
                )}
                {canEverywhere("branch.delete") &&
                  (place.closed ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={setClosed.isPending}
                      onClick={() =>
                        setClosed.mutate({ at, id: place.id, closed: false })
                      }
                    >
                      Reopen
                    </Button>
                  ) : (
                    <ConfirmButton
                      label="Close"
                      title={`Close ${place.name}?`}
                      description="It can no longer be chosen. What was written with it stays."
                      confirmLabel={`Close ${words.one}`}
                      disabled={setClosed.isPending}
                      onConfirm={() =>
                        setClosed.mutate({ at, id: place.id, closed: true })
                      }
                    />
                  ))}
              </ItemActions>
            </Item>
          ))}
        </DividedList>
      )}
      {editing && (
        <PlaceSheet
          kind={kind}
          place={editing === "new" ? null : editing}
          divisionTypes={divisionTypes}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

function PlaceSheet({
  kind,
  place,
  divisionTypes,
  onClose,
}: {
  kind: PlaceKind
  place: Place | null
  divisionTypes: string[]
  onClose: () => void
}) {
  const { settings, openBranches } = useWorkspace()
  const refresh = useRefresh()
  const words = WORDS[kind]
  const form = useForm<
    z.input<typeof placeSchema>,
    unknown,
    z.output<typeof placeSchema>
  >({
    resolver: zodResolver(placeSchema),
    defaultValues: {
      kind,
      name: place?.name ?? "",
      branchId:
        place?.branchId ??
        (kind === "unit" && openBranches.length === 1 ? openBranches[0].id : ""),
      division: place?.division ?? "",
      phone: place?.phone ?? "",
      email: place?.email ?? "",
      address: (place?.address as Address | undefined) ?? EMPTY_PROFILE.address,
    },
  })
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SavePlaceDocument, {
        at: settings.at,
        id: place?.id ?? null,
        values,
      })
      toast.success("Saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="text-lg">
            {place ? `Edit ${place.name}` : words.add}
          </SheetTitle>
          <SheetDescription>{words.hint}</SheetDescription>
        </SheetHeader>
        <FormProvider {...form}>
          <form
            id="place"
            noValidate
            onSubmit={submit}
            className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4"
          >
            <ContextField name="name" label="Name" />
            <SelectField
              control={form.control}
              name="branchId"
              label="Branch"
              emptyValue={kind === "location" ? NONE : undefined}
              options={[
                ...(kind === "location"
                  ? [{ value: NONE, label: "Belongs to no branch" }]
                  : []),
                ...openBranches.map((branch) => ({
                  value: branch.id,
                  label: branch.name,
                })),
              ]}
            />
            {kind === "unit" && divisionTypes.length > 0 && (
              <SelectField
                control={form.control}
                name="division"
                label="Division type"
                emptyValue={NONE}
                options={[
                  { value: NONE, label: "None" },
                  ...divisionTypes.map((name) => ({ value: name, label: name })),
                ]}
              />
            )}
            <div className="grid gap-5 sm:grid-cols-2">
              <ContextField name="phone" label="Phone" type="tel" />
              <ContextField name="email" label="Email" type="email" />
            </div>
            <AddressFields prefix="address" />
          </form>
        </FormProvider>
        <SheetFooter>
          <FieldError errors={[form.formState.errors.root]} />
          <SubmitButton form="place" size="default" pending={form.formState.isSubmitting}>
            Save
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
