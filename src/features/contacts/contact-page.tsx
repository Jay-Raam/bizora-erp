"use client"

import { useState } from "react"
import Link from "next/link"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { RecordHistory } from "@/features/history/record-history"
import { DocumentTable } from "@/features/trade/document-list"
import { CONTACT_PAGE, PAYMENTS } from "@/features/trade/kinds"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ContactDocument,
  SetContactClosedDocument,
  type ContactQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { stateName } from "@/shared/india"
import { formatMoney } from "@/shared/money"
import { TDS_KINDS } from "@/shared/tds"
import { DOCUMENT_KINDS, PARTY, type Side } from "@/shared/trade/document-kinds"
import { ContactSheet } from "./contact-sheet"

type Contact = ContactQuery["contact"]

export function ContactPage({ side, id }: { side: Side; id: string }) {
  const { at, can, basePath } = useWorkspace()
  const words = PARTY[side]
  const mayRead = can(side === "sales" ? "invoice.view" : "bill.view")
  const allowed = can(`${CONTACT_PAGE[side]}.view`)
  const query = useApi(ContactDocument, { at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what={words.many.toLowerCase()} />
  if (query.isPending) return <Skeleton className="h-96" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { contact } = query.data
  const kind = side === "sales" ? "invoice" : "bill"
  const amount = side === "sales" ? contact.owesUs : contact.weOwe

  return (
    <div className="flex flex-col gap-8">
      <div>
        <BackLink href={`${basePath}${words.path}`}>{words.many}</BackLink>
        <PageHeader title={contact.name} description={stateName(contact.stateCode)}>
          {contact.closed && <Badge variant="secondary">Closed</Badge>}
        </PageHeader>
      </div>
      {mayRead && (
        <div>
          <p className="text-sm text-muted-foreground">
            {side === "sales" ? "Owes us" : "We owe"}
          </p>
          <p className="mt-1 text-4xl font-semibold tracking-tight">
            {formatMoney(amount)}
          </p>
          {amount < 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              Below zero: there is an advance or a note that nobody has used yet.
            </p>
          )}
        </div>
      )}
      <Actions side={side} contact={contact} />
      <Facts
        className="lg:grid-cols-6"
        facts={[
          { label: "GSTIN", value: contact.gstin ?? "Not registered" },
          { label: "Address", value: contact.address },
          { label: "Email", value: contact.email },
          { label: "Phone", value: contact.phone },
          { label: "Days to pay", value: contact.termsDays },
          ...(side === "sales"
            ? [
                { label: "Credit limit", value: describeLimit(contact, mayRead) },
                { label: "Price list", value: contact.priceList ?? "Normal rates" },
              ]
            : [{ label: "TDS", value: describeTds(contact) }]),
        ]}
      />
      {mayRead && (
        <section>
          <h2 className="mb-3 text-lg font-semibold tracking-tight">
            {DOCUMENT_KINDS[kind].plural}
          </h2>
          <DocumentTable kind={kind} contactId={contact.id} />
        </section>
      )}
      <RecordHistory entityType="contact" entityId={contact.id} />
    </div>
  )
}

function describeTds({ tdsKind, hasPan }: Contact) {
  if (!tdsKind) return "None"
  const { label } = TDS_KINDS[tdsKind]
  return hasPan ? label : `${label}. The PAN is missing.`
}

/** What is left of it only for people who may see what the customer owes. */
function describeLimit({ creditLimit, owesUs }: Contact, showsLeft: boolean) {
  if (creditLimit === null) return "No limit"
  const left = creditLimit - owesUs
  return showsLeft
    ? `${formatMoney(creditLimit)}, ${left > 0 ? `${formatMoney(left)} left` : "used up"}`
    : formatMoney(creditLimit)
}

function Actions({ side, contact }: { side: Side; contact: Contact }) {
  const { at, can, basePath } = useWorkspace()
  const [editing, setEditing] = useState(false)
  const setClosed = useChange(
    SetContactClosedDocument,
    contact.closed ? "Back in use" : "Closed"
  )
  const kind = side === "sales" ? "invoice" : "bill"
  const { label, path } = DOCUMENT_KINDS[kind]
  const newPage = (base: string) => `${basePath}${base}/new?contact=${contact.id}`

  return (
    <div className="flex flex-wrap gap-2">
      {!contact.closed && can(`${kind}.add`) && (
        <Button asChild>
          <Link href={newPage(path)}>New {label.toLowerCase()}</Link>
        </Button>
      )}
      {!contact.closed && can(`${PAYMENTS[side].page}.add`) && (
        <Button variant="outline" asChild>
          <Link href={newPage(PAYMENTS[side].path)}>
            {side === "sales" ? "Record money received" : "Record a payment"}
          </Link>
        </Button>
      )}
      {side === "sales" && can("salesReport.view") && (
        <Button variant="outline" asChild>
          <Link href={`${basePath}/reports/customerStatement?contact=${contact.id}`}>
            Statement
          </Link>
        </Button>
      )}
      {can(`${CONTACT_PAGE[side]}.edit`) && (
        <Button variant="outline" onClick={() => setEditing(true)}>
          Edit
        </Button>
      )}
      {can(`${CONTACT_PAGE[side]}.delete`) && (
        <>
          {contact.closed ? (
            <Button
              variant="outline"
              onClick={() => setClosed.mutate({ at, id: contact.id, closed: false })}
            >
              Use again
            </Button>
          ) : (
            <ConfirmButton
              size="default"
              label="Close"
              title={`Close ${contact.name}?`}
              description="New documents can no longer use this contact. Everything already written stays."
              confirmLabel="Close contact"
              onConfirm={() => setClosed.mutate({ at, id: contact.id, closed: true })}
            />
          )}
        </>
      )}
      {editing && (
        <ContactSheet side={side} contact={contact} onClose={() => setEditing(false)} />
      )}
    </div>
  )
}
