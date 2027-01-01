import { handleLabels } from "@/server/http/labels-handler"

export const POST = (request: Request) => handleLabels(request)
