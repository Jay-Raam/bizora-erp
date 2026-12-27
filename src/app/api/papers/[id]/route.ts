import { handlePaper } from "@/server/http/papers-handler"

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/papers/[id]">
) {
  return handlePaper(request, (await params).id)
}
