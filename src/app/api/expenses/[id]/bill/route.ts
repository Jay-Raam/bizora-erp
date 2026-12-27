import { handleBill, handleBillUpload } from "@/server/http/bills-handler"

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/expenses/[id]/bill">
) {
  return handleBill(request, (await params).id)
}

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/expenses/[id]/bill">
) {
  return handleBillUpload(request, (await params).id)
}
