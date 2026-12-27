"use client"

import { HomeScreen } from "@/features/home/home-screen"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { Checklist } from "./checklist"
import { SetupWaiting } from "./setup-waiting"
import { Tutorial } from "./tutorial"

/** Home shows the first steps until a new organisation has finished them. */
export function Home() {
  const { organisation, canEverywhere } = useWorkspace()
  if (organisation.stage === "done") return <HomeScreen />
  if (!canEverywhere("organisation.edit")) return <SetupWaiting />
  return (
    <>
      {organisation.stage === "tutorial" && <Tutorial />}
      <Checklist />
    </>
  )
}
