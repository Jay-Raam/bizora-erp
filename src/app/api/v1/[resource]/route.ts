import { handleRead } from "@/server/http/v1-handler"

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/v1/[resource]">
) {
  return handleRead(request, (await params).resource)
}
