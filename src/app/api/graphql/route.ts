import { after } from "next/server"
import { doWaitingWork } from "@/server/background/due-work"
import { isServerless } from "@/server/config"
import { handleGraphql } from "@/server/http/graphql-handler"

export async function POST(request: Request) {
  // Where no process runs beside the app, its work is done after the answer.
  if (isServerless()) after(doWaitingWork)
  return handleGraphql(request)
}
