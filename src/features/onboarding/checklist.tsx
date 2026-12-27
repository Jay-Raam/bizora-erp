"use client"

import Link from "next/link"
import { CheckCircle2Icon, CircleDotIcon, CircleIcon } from "lucide-react"
import { LoadError } from "@/components/common/load-error"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  FinishOnboardingDocument,
  OnboardingStepsDocument,
  type OnboardingStepStatus,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { cn } from "@/lib/utils"
import { STEPS } from "@/shared/onboarding/setup.schema"

const LOOKS = {
  pending: { word: "Pending", Icon: CircleIcon, color: "text-muted-foreground" },
  inProgress: { word: "In progress", Icon: CircleDotIcon, color: "text-primary" },
  completed: { word: "Completed", Icon: CheckCircle2Icon, color: "text-primary" },
} satisfies Record<OnboardingStepStatus, object>

/** The first steps of a new organisation, joined in one line, in their order. */
export function Checklist() {
  const { settings, basePath, organisation } = useWorkspace()
  const { at } = settings
  const query = useApi(OnboardingStepsDocument, { at })
  const finish = useChange(FinishOnboardingDocument, "Everything is ready")
  if (query.isPending) return <Skeleton className="h-96 max-w-2xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const steps = query.data.onboardingSteps
  const done = steps.filter((step) => step.status === "completed").length
  /** The first step still to do. Those after it wait for it. */
  const next = steps.findIndex((step) => step.status !== "completed")

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader
        title={`Get ${organisation.name} ready`}
        description={`${done} of ${steps.length} steps completed. The rest of the app opens after the last one.`}
      />
      <Progress value={(done / steps.length) * 100} aria-label="Steps completed" />
      <ol className="flex flex-col">
        {steps.map((step, index) => {
          const { title, hint, path } = STEPS[step.key]
          const { word, Icon, color } = LOOKS[step.status]
          const isLocked = next !== -1 && index > next
          return (
            <li key={step.key} className="flex gap-4">
              <div className="flex flex-col items-center">
                <Icon className={cn("size-6 shrink-0", color)} aria-hidden />
                {index < steps.length - 1 && (
                  <span className="w-px flex-1 bg-border" aria-hidden />
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-3 pb-6">
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-center gap-2 font-medium">
                    {title}
                    <Badge
                      variant={step.status === "completed" ? "secondary" : "outline"}
                    >
                      {word}
                    </Badge>
                  </h2>
                  <p className="text-sm text-muted-foreground">{hint}</p>
                  {step.key === "employeeSetup" && !isLocked && (
                    <Link
                      href={`${basePath}/settings/people`}
                      className="text-sm font-medium underline underline-offset-4"
                    >
                      Add a department
                    </Link>
                  )}
                </div>
                {isLocked ? (
                  <Button variant="outline" size="sm" disabled>
                    After the step above
                  </Button>
                ) : (
                  <Button
                    variant={index === next ? "default" : "outline"}
                    size="sm"
                    asChild
                  >
                    <Link href={`${basePath}${path}`} aria-label={`Open: ${title}`}>
                      Open
                    </Link>
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      {next === -1 && (
        <SubmitButton
          type="button"
          className="self-start"
          pending={finish.isPending}
          disabled={finish.isPending}
          onClick={() => finish.mutate({ at })}
        >
          I have completed all steps
        </SubmitButton>
      )}
    </div>
  )
}
