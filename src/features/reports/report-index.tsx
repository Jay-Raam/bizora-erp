"use client"

import Link from "next/link"
import { ChevronRightIcon } from "lucide-react"
import { DividedList } from "@/components/common/divided-list"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ALL_REPORTS, reportEntry } from "@/shared/reports/catalog"

const GROUPS = ["Finance", "Sales", "Purchases", "Stock", "People", "Payroll"] as const

/** Only the reports this person may open. */
export function ReportIndex() {
  const { basePath, branch, can, canEverywhere } = useWorkspace()
  const allowed = ALL_REPORTS.filter((id) => can(reportEntry(id).right))
  if (allowed.length === 0) return <NoAccess what="reports" />
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reports"
        description={branch ? `Only ${branch.name}` : "All your branches together"}
      />
      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
        {GROUPS.map((group) => {
          const reports = allowed.filter((id) => reportEntry(id).group === group)
          if (reports.length === 0) return null
          return (
            <section key={group}>
              <h2 className="mb-2 text-lg font-semibold tracking-tight">{group}</h2>
              <DividedList>
                {reports.map((id) => (
                  <ReportLink
                    key={id}
                    href={`${basePath}/reports/${id}`}
                    title={reportEntry(id).label}
                    description={reportEntry(id).description}
                  />
                ))}
                {group === "Finance" && (
                  <ReportLink
                    href={`${basePath}/accounting/trial-balance`}
                    title="Trial balance"
                    description="Every balance on one day"
                  />
                )}
              </DividedList>
            </section>
          )
        })}
        {canEverywhere("gstReturn.view") && (
          <section>
            <h2 className="mb-2 text-lg font-semibold tracking-tight">GST</h2>
            <DividedList>
              <ReportLink
                href={`${basePath}/gst`}
                title="GSTR-1 and GSTR-3B"
                description="Returns for each GSTIN, with the HSN summary"
              />
              <ReportLink
                href={`${basePath}/gst/matching`}
                title="Purchases and GSTR-2B"
                description="Our bills beside what the vendors reported"
              />
            </DividedList>
          </section>
        )}
      </div>
    </div>
  )
}

function ReportLink({
  href,
  title,
  description,
}: {
  href: string
  title: string
  description: string
}) {
  return (
    <Item asChild className="flex-nowrap px-1 py-3">
      <Link href={href}>
        <ItemContent>
          <ItemTitle>{title}</ItemTitle>
          <ItemDescription>{description}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden />
        </ItemActions>
      </Link>
    </Item>
  )
}
