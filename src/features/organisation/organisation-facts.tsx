import { Facts } from "@/components/common/facts"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { STATES } from "@/shared/india"
import {
  addressLines,
  type OrganisationProfile,
} from "@/shared/organisation/profile.schema"

/** The details of a company to read. What was never filled in is not shown. */
export function OrganisationFacts({ profile }: { profile: OrganisationProfile }) {
  const { address, contacts, directors } = profile
  const state = STATES.find((one) => one.code === address.stateCode)?.name ?? ""
  const isAddress = address.line1 !== "" || address.city !== ""
  return (
    <div className="flex flex-col gap-10">
      <Section
        title="Details"
        filled={[
          { label: "Legal name", value: profile.legalName },
          { label: "Short code", value: profile.code },
          { label: "Type", value: profile.type },
          { label: "Industry", value: profile.industry },
          {
            label: "Founded on",
            value: profile.establishedOn && formatDate(profile.establishedOn),
          },
          { label: "Website", value: profile.website },
          { label: "Company email", value: profile.email },
          { label: "Mobile", value: profile.mobile },
          { label: "Landline", value: profile.landline },
        ]}
      />
      <Section
        title="Registered address"
        filled={[
          {
            label: "Address",
            value: isAddress ? addressLines(address, state).join(", ") : "",
          },
        ]}
      />
      <People
        title="Contact people"
        headings={["Name", "Job title", "Mobile", "Email"]}
        rows={contacts.map((one) => [one.name, one.designation, one.mobile, one.email])}
      />
      <Section
        title="Tax and registrations"
        filled={[
          { label: "PAN", value: profile.pan },
          { label: "TAN", value: profile.tan },
          { label: "MSME registration", value: profile.msme },
          { label: "PF registration", value: profile.pf },
          { label: "ESI registration", value: profile.esi },
        ]}
      />
      <People
        title="Directors and partners"
        headings={["Name", "Position", "Share"]}
        rows={directors.map((one) => [one.name, one.position, formatRate(one.share)])}
      />
      <Section title="Notes" filled={[{ label: "Notes", value: profile.notes }]} />
    </div>
  )
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-lg font-semibold tracking-tight">{children}</h2>
}

function Section({
  title,
  filled,
}: {
  title: string
  filled: { label: string; value: string }[]
}) {
  if (filled.every((fact) => fact.value === "")) return null
  return (
    <section className="flex flex-col gap-3">
      <Heading>{title}</Heading>
      <Facts facts={filled} />
    </section>
  )
}

function People({
  title,
  headings,
  rows,
}: {
  title: string
  headings: string[]
  rows: string[][]
}) {
  if (rows.length === 0) return null
  return (
    <section className="flex flex-col gap-3">
      <Heading>{title}</Heading>
      <Table>
        <TableHeader>
          <TableRow>
            {headings.map((heading) => (
              <TableHead key={heading}>{heading}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((cells, index) => (
            <TableRow key={index}>
              {cells.map((cell, column) => (
                <TableCell key={headings[column]}>{cell}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  )
}
