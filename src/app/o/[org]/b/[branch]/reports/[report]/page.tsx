import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ReportScreen } from "@/features/reports/report-screen"
import { ALL_REPORTS, reportEntry } from "@/shared/reports/catalog"

type Props = PageProps<"/o/[org]/b/[branch]/reports/[report]">

const findReport = async (params: Props["params"]) => {
  const { report } = await params
  return ALL_REPORTS.find((id) => id === report)
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = await findReport(params)
  return { title: id && reportEntry(id).label }
}

export default async function Page({ params }: Props) {
  const id = await findReport(params)
  if (!id) notFound()
  return <ReportScreen key={id} id={id} />
}
