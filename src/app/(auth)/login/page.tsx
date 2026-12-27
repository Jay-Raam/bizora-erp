import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { LoginForm } from "@/features/auth/login-form"
import { getSession } from "@/server/http/session"
import { returnPath } from "@/shared/return-path"

export const metadata: Metadata = { title: "Sign in" }

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next } = await searchParams
  // Only an address inside this app. The page itself checks what the person may see.
  const back = returnPath(typeof next === "string" ? next : null)
  if (await getSession()) redirect(back ?? "/organisations")
  return <LoginForm back={back} />
}
