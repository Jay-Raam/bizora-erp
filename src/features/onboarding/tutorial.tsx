"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { FinishTutorialDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { APP_NAME } from "@/shared/app"

const CARDS = [
  {
    title: `Welcome to ${APP_NAME}`,
    text: "Your organisation is set up. A short tour, then eight steps to get it ready for work.",
  },
  {
    title: "The menu on the left",
    text: "It shows the pages you may open. Settings holds your organisation, team and roles. More appears when the steps are done.",
  },
  {
    title: "Branch and search",
    text: "At the top left you change branch or organisation. Press Ctrl K, or the search box, to jump to any page.",
  },
  {
    title: "Your checklist",
    text: "Home now shows the steps in order: bank, employee setup, number prefixes, roles, employees and approvals. The rest of the app opens when all are done.",
  },
]

/** Shown once, between the setup and the checklist. */
export function Tutorial() {
  const { settings } = useWorkspace()
  const [at, setAt] = useState(0)
  const finish = useChange(FinishTutorialDocument, "Let's get started")
  const card = CARDS[at]
  const isLast = at === CARDS.length - 1
  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{card.title}</DialogTitle>
          <DialogDescription>{card.text}</DialogDescription>
        </DialogHeader>
        <Progress
          value={((at + 1) / CARDS.length) * 100}
          aria-label={`Card ${at + 1} of ${CARDS.length}`}
        />
        <DialogFooter>
          {at > 0 && (
            <Button variant="ghost" onClick={() => setAt(at - 1)}>
              Back
            </Button>
          )}
          <Button
            disabled={finish.isPending}
            onClick={() => (isLast ? finish.mutate({ at: settings.at }) : setAt(at + 1))}
          >
            {isLast ? "Start the checklist" : "Next"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
