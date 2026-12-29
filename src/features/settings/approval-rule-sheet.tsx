"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { PlusIcon } from "lucide-react"
import { Controller, FormProvider, useFieldArray, useForm } from "react-hook-form"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  DeleteApprovalRuleDocument,
  SaveApprovalRuleDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useChange, useRefresh } from "@/lib/use-change"
import {
  APPROVAL_KINDS,
  approvalRuleSchema,
  type ApprovalKind,
  type ApprovalRuleValues,
  type ApprovalStep,
} from "@/shared/approvals/approval.schema"
import { ConditionFields } from "./approval-condition-fields"
import type { Rule } from "./approval-rules-settings"
import { StepFields } from "./approval-step-fields"

const NEW_STEP: ApprovalStep = {
  approvers: [{ type: "right" }],
  needs: "one",
  timeLimit: null,
}

/** Builds a rule: when it applies, and who approves, in which order and how fast. */
export function ApprovalRuleSheet({
  kind,
  rule,
  onClose,
}: {
  kind: ApprovalKind
  rule: Rule | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const remove = useChange(DeleteApprovalRuleDocument, "Rule deleted")
  const form = useForm<ApprovalRuleValues>({
    resolver: zodResolver(approvalRuleSchema),
    defaultValues: {
      kind,
      name: rule?.name ?? "",
      active: rule?.active ?? true,
      conditions: rule?.conditions ?? [],
      steps: rule?.steps ?? [NEW_STEP],
    },
  })
  const steps = useFieldArray({ control: form.control, name: "steps" })
  const { errors, isSubmitting } = form.formState
  const conditionError = Object.values(errors.conditions ?? {})
    .flatMap((condition) => Object.values(condition ?? {}))
    .find((error): error is { message: string } => typeof error?.message === "string")

  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SaveApprovalRuleDocument, { at, id: rule?.id ?? null, ...values })
      toast.success(rule ? "Rule saved" : "Rule added")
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
          <SheetTitle className="text-lg">{rule ? rule.name : "New rule"}</SheetTitle>
          <SheetDescription>
            {APPROVAL_KINDS[kind].label}. Requests already running keep their old levels.
          </SheetDescription>
        </SheetHeader>
        <FormProvider {...form}>
          <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <FieldGroup className="flex-1 overflow-y-auto px-4">
              <TextField
                label="Name"
                placeholder="Journals above ₹50,000"
                registration={form.register("name")}
                error={errors.name}
              />
              <Controller
                control={form.control}
                name="active"
                render={({ field }) => (
                  <Field orientation="horizontal">
                    <FieldLabel htmlFor="active">Use this rule</FieldLabel>
                    <Switch
                      id="active"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </Field>
                )}
              />
              <section className="flex flex-col gap-3">
                <h3 className="font-semibold">When</h3>
                <ConditionFields kind={kind} />
              </section>
              <section className="flex flex-col gap-3">
                <h3 className="font-semibold">Who approves</h3>
                <FieldDescription>
                  Levels go one after the other. If nobody fits a level, it goes to the
                  owner.
                </FieldDescription>
                {steps.fields.map((step, index) => (
                  <StepFields
                    key={step.id}
                    index={index}
                    onRemove={
                      steps.fields.length > 1 ? () => steps.remove(index) : undefined
                    }
                  />
                ))}
                {steps.fields.length < 5 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="self-start"
                    onClick={() => steps.append(NEW_STEP)}
                  >
                    <PlusIcon /> Add level
                  </Button>
                )}
              </section>
            </FieldGroup>
            <SheetFooter>
              {/* The first condition with a mistake. Its box has no room for a text of its own. */}
              <FieldError errors={[conditionError, errors.root]} />
              <SubmitButton pending={isSubmitting}>
                {rule ? "Save rule" : "Add rule"}
              </SubmitButton>
              {rule && (
                <ConfirmButton
                  type="button"
                  size="default"
                  label="Delete rule"
                  title={`Delete ${rule.name}?`}
                  description="New requests stop using it. Running ones go on."
                  confirmLabel="Delete rule"
                  onConfirm={() =>
                    remove.mutate({ at, id: rule.id }, { onSuccess: onClose })
                  }
                />
              )}
            </SheetFooter>
          </form>
        </FormProvider>
      </SheetContent>
    </Sheet>
  )
}
