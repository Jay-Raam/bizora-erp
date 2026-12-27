import { handleImage } from "@/server/http/images-handler"

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/images/[kind]">
) {
  return handleImage(request, (await params).kind)
}
