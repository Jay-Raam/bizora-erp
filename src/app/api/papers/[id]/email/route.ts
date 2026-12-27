import { after } from "next/server"
import { doWaitingWork } from "@/server/background/due-work"
import { isServerless } from "@/server/config"
import { handlePaperEmail } from "@/server/http/papers-handler"

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/papers/[id]/email">
) {
  // There is no background process on Vercel, so the email leaves right after the answer.
  if (isServerless()) after(doWaitingWork)
  return handlePaperEmail(request, (await params).id)
}
