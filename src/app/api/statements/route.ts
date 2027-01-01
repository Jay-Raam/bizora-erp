import { after } from "next/server"
import { doWaitingWork } from "@/server/background/due-work"
import { isServerless } from "@/server/config"
import { handleStatement } from "@/server/http/statements-handler"

export async function POST(request: Request) {
  // There is no background process on Vercel, so the email leaves right after the answer.
  if (isServerless()) after(doWaitingWork)
  return handleStatement(request)
}
