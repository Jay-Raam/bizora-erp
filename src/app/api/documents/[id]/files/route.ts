import {
  handleDocumentFile,
  handleDocumentUpload,
} from "@/server/http/document-files-handler"

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/documents/[id]/files">
) {
  return handleDocumentFile(request, (await params).id)
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/documents/[id]/files">
) {
  return handleDocumentUpload(request, (await params).id)
}
