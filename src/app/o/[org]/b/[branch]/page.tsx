import type { Metadata } from "next"
import { Home } from "@/features/onboarding/home"

export const metadata: Metadata = { title: "Home" }

export default function HomePage() {
  return <Home />
}
