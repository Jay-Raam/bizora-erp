import type { Metadata } from "next"
import { RegisterForm } from "@/features/auth/register-form"

export const metadata: Metadata = { title: "Register" }

export default async function RegisterPage({ searchParams }: PageProps<"/register">) {
  const invited = (await searchParams).invited !== undefined
  // A new form when the kind changes, so that nothing typed for one is checked by the other.
  return <RegisterForm key={String(invited)} invited={invited} />
}
