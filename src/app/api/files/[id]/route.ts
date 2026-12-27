import { handleDownload } from "@/server/http/files-handler"

export async function GET(request: Request, { params }: RouteContext<"/api/files/[id]">) {
  return handleDownload(request, (await params).id)
}
