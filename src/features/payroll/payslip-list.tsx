"use client"

import Link from "next/link"
import { DividedList } from "@/components/common/divided-list"
import { Badge } from "@/components/ui/badge"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { MyPayslipsDocument, type MyPayslipsQuery } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatMonth } from "@/shared/dates"
import { formatMoney } from "@/shared/money"

type Row = MyPayslipsQuery["myPayslips"][number]

export function PayslipList({ rows, path }: { rows: Row[]; path: string }) {
  const { basePath } = useWorkspace()
  return (
    <DividedList>
      {rows.map((row) => (
        <Item key={row.id} asChild className="flex-nowrap px-1 py-3">
          <Link href={`${basePath}${path}/${row.id}`}>
            <ItemContent>
              <ItemTitle>{formatMonth(row.month)}</ItemTitle>
              <ItemDescription>Earned {formatMoney(row.gross)}</ItemDescription>
            </ItemContent>
            {!row.isPaid && <Badge variant="secondary">Not paid yet</Badge>}
            <span className="font-medium tabular-nums">{formatMoney(row.net)}</span>
          </Link>
        </Item>
      ))}
    </DividedList>
  )
}

/** On "My work". Shows nothing before the first payslip. */
export function MyPayslips() {
  const { at } = useWorkspace().settings
  const { data } = useApi(MyPayslipsDocument, { at })
  if (!data || data.myPayslips.length === 0) return null
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold tracking-tight">My payslips</h2>
      <PayslipList rows={data.myPayslips.slice(0, 12)} path="/people/me/payslips" />
    </section>
  )
}
