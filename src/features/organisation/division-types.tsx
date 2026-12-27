"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { DividedList } from "@/components/common/divided-list"
import { ListEmpty } from "@/components/common/list-empty"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Item, ItemActions, ItemContent, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SaveDivisionTypesDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { divisionTypesSchema } from "@/shared/organisation/profile.schema"

/** The names that units can choose from, such as "Production" and "Office". */
export function DivisionTypes({ names }: { names: string[] }) {
  const { settings, canEverywhere } = useWorkspace()
  const refresh = useRefresh()
  const [typed, setTyped] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const editable = canEverywhere("organisation.edit")
  const save = useMutation({
    mutationFn: (next: string[]) =>
      callApi(SaveDivisionTypesDocument, { at: settings.at, names: next }),
    onSuccess: async () => {
      toast.success("Saved")
      setTyped("")
      await refresh()
    },
    onError: (error) => setProblem(messageOf(error)),
  })

  function add(event: React.FormEvent) {
    event.preventDefault()
    const result = divisionTypesSchema.safeParse([...names, typed])
    if (!result.success) return setProblem(result.error.issues[0].message)
    save.mutate(result.data)
  }

  return (
    <section className="flex max-w-xl flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        Names that units can choose from, such as Production or Office.
      </p>
      {names.length === 0 ? (
        <ListEmpty title="No division types yet" hint="Units work without them too." />
      ) : (
        <DividedList>
          {names.map((name) => (
            <Item key={name} className="px-1 py-2.5">
              <ItemContent>
                <ItemTitle>{name}</ItemTitle>
              </ItemContent>
              {editable && (
                <ItemActions>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${name}`}
                    disabled={save.isPending}
                    onClick={() => save.mutate(names.filter((one) => one !== name))}
                  >
                    <XIcon />
                  </Button>
                </ItemActions>
              )}
            </Item>
          ))}
        </DividedList>
      )}
      {editable && (
        <form noValidate onSubmit={add} className="flex items-end gap-2">
          <Field data-invalid={problem !== null}>
            <FieldLabel htmlFor="division">New division type</FieldLabel>
            <Input
              id="division"
              value={typed}
              aria-invalid={problem !== null}
              onChange={(event) => {
                setTyped(event.target.value)
                setProblem(null)
              }}
            />
            <FieldError>{problem}</FieldError>
          </Field>
          <Button type="submit" variant="outline" disabled={save.isPending}>
            <PlusIcon /> Add
          </Button>
        </form>
      )}
    </section>
  )
}
