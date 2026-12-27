import "server-only"
import { setupSchema, STEP_KEYS, STEP_STATUSES } from "@/shared/onboarding/setup.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./onboarding.service"

const StepKeyEnum = builder.enumType("OnboardingStepKey", { values: STEP_KEYS })
const StepStatusEnum = builder.enumType("OnboardingStepStatus", {
  values: STEP_STATUSES,
})

type Step = Awaited<ReturnType<typeof service.loadSteps>>[number]
const OnboardingStep = builder.objectRef<Step>("OnboardingStep").implement({
  fields: (t) => ({
    key: t.expose("key", { type: StepKeyEnum }),
    status: t.expose("status", { type: StepStatusEnum }),
  }),
})

builder.queryFields((t) => ({
  onboardingSteps: t.field({
    type: [OnboardingStep],
    extensions: allow("organisation.edit"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => service.loadSteps(inside(context)),
  }),
}))

builder.mutationFields((t) => ({
  completeSetup: t.boolean({
    description: "Saves the details of a new organisation and locks them.",
    extensions: allow("organisation.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      name: t.arg.string({ required: true }),
      gstin: t.arg.string({ required: true }),
      profile: t.arg({ type: "ProfileDocument", required: true }),
    },
    resolve: async (_, { name, gstin, profile }, context) => {
      await service.completeSetup(
        inside(context),
        check(setupSchema, { name, gstin, profile })
      )
      return true
    },
  }),
  finishTutorial: t.boolean({
    extensions: allow("organisation.edit"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      await service.finishTutorial(inside(context))
      return true
    },
  }),
  finishOnboarding: t.boolean({
    extensions: allow("organisation.edit"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: async (_, _args, context) => {
      await service.finishOnboarding(inside(context))
      return true
    },
  }),
}))
