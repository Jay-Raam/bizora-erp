"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusIcon } from "lucide-react"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  EmployeesDocument,
  type EmployeesQuery,
  type EmployeeView,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { formatDate } from "@/shared/dates"
import { EMPLOYEE_STATUS } from "@/shared/people/status"
import { EmployeeStatusBadge, initialsOf } from "./employee-status"

type Row = EmployeesQuery["employees"]["rows"][number]

const VIEWS: { value: EmployeeView; label: string }[] = [
  { value: "here", label: "Working here" },
  { value: "probation", label: "Probation" },
  { value: "notice", label: "On notice" },
  { value: "left", label: "Left" },
]

export function EmployeeList() {
  const { at, basePath, branch, can } = useWorkspace()
  const router = useRouter()
  const [view, setView] = useTabState<EmployeeView>("view", "here")
  const list = useRemoteList<"name" | "code" | "joinedOn">({ id: "name", desc: false })
  const allowed = can("employee.view")
  const employees = useApi(
    EmployeesDocument,
    { at, view, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="employees" />
  const page = employees.data?.employees
  const href = (row: Row) => `${basePath}/people/employees/${row.id}`

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Employees"
        description={page && `${page.total} ${page.total === 1 ? "person" : "people"}`}
      >
        {can("employee.add") && (
          <Button asChild>
            <Link href={`${basePath}/people/employees/new`}>
              <PlusIcon /> Add employee
            </Link>
          </Button>
        )}
      </PageHeader>
      {employees.isError ? (
        <LoadError error={employees.error} onRetry={() => employees.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(href, !branch)}
          onOpen={(row) => router.push(href(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: employees.isPending,
            file: {
              name: "Employees",
              load: async (part) =>
                (
                  await callApi(EmployeesDocument, {
                    at,
                    view,
                    ...list.variables,
                    ...part,
                  })
                ).employees,
            },
          }}
          toolbar={
            <ListToolbar
              views={VIEWS}
              view={view}
              onView={(next) => {
                setView(next)
                list.goToStart()
              }}
              search={list.search}
              onSearch={list.setSearch}
              searchLabel="Search employees"
              placeholder="Name, code, job or department"
            />
          }
          empty={
            <ListEmpty
              title="Nobody here"
              hint="Add the people who work here. They do not all need a sign-in."
            />
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={href(row)}>
                <ItemMedia>
                  <Avatar size="lg">
                    <AvatarFallback>{initialsOf(row.name)}</AvatarFallback>
                  </Avatar>
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.name}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {row.jobTitle}
                    {!branch && `, ${row.branch}`}
                  </ItemDescription>
                </ItemContent>
                <EmployeeStatusBadge status={row.status} />
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}

function columns(href: (row: Row) => string, showBranch: boolean): ListColumn<Row>[] {
  const text = (
    id: string,
    label: string,
    value: (row: Row) => string
  ): ListColumn<Row> => ({
    id,
    label,
    header: label,
    accessorFn: value,
    enableSorting: false,
  })
  return [
    {
      id: "name",
      label: "Name",
      header: "Name",
      accessorFn: (row) => row.name,
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          href={href(row.original)}
          className="flex items-center gap-3 font-medium underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          <Avatar>
            <AvatarFallback>{initialsOf(row.original.name)}</AvatarFallback>
          </Avatar>
          {row.original.name}
        </Link>
      ),
    },
    { id: "code", label: "Code", header: "Code", accessorFn: (row) => row.code },
    text("job", "Job title", (row) => row.jobTitle),
    text("department", "Department", (row) => row.department ?? ""),
    ...(showBranch ? [text("branch", "Branch", (row) => row.branch)] : []),
    {
      id: "joinedOn",
      label: "Joined",
      header: "Joined",
      type: "date",
      accessorFn: (row) => row.joinedOn,
      cell: ({ row }) => formatDate(row.original.joinedOn),
    },
    {
      id: "status",
      label: "Status",
      header: "Status",
      words: (row) => EMPLOYEE_STATUS[row.status],
      accessorFn: (row) => row.status,
      enableSorting: false,
      cell: ({ row }) => <EmployeeStatusBadge status={row.original.status} />,
    },
  ]
}
