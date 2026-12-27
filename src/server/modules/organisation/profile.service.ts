import "server-only"
import { and, asc, eq, isNull } from "drizzle-orm"
import { formatDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { stateName } from "@/shared/india"
import {
  addressLines,
  EMPTY_PROFILE,
  type Address,
  type OrganisationProfile,
  type PlaceKind,
  type PlaceValues,
} from "@/shared/organisation/profile.schema"
import { branches, organisations, places } from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"
import { findBranch, refuseWhenLocked } from "./organisation.service"

/** What was never filled in is empty, also fields that did not exist when it was saved. */
export const profileOf = (organisation: {
  profile: Partial<OrganisationProfile>
}): OrganisationProfile => ({
  ...EMPTY_PROFILE,
  ...organisation.profile,
  address: { ...EMPTY_PROFILE.address, ...organisation.profile.address },
})

const PROFILE_LABELS = {
  legalName: "Legal name",
  code: "Code",
  type: "Type",
  industry: "Industry",
  establishedOn: "Founded on",
  website: "Website",
  email: "Email",
  mobile: "Mobile",
  landline: "Landline",
  address: "Address",
  pan: "PAN",
  tan: "TAN",
  msme: "MSME registration",
  pf: "PF registration",
  esi: "ESI registration",
  contacts: "Contacts",
  directors: "Directors",
  notes: "Notes",
}

const writeAddress = (address: Address) =>
  addressLines(address, address.stateCode ? stateName(address.stateCode) : "").join(", ")

const describe = (profile: OrganisationProfile) => ({
  ...profile,
  establishedOn: profile.establishedOn && formatDate(profile.establishedOn),
  // The country is always there, so alone it is no address.
  address:
    profile.address.line1 || profile.address.city ? writeAddress(profile.address) : "",
  contacts: profile.contacts
    .map((one) =>
      [one.name, one.designation, one.mobile, one.email].filter(Boolean).join(", ")
    )
    .join("; "),
  directors: profile.directors
    .map((one) =>
      [one.name, one.position, formatRate(one.share)].filter(Boolean).join(", ")
    )
    .join("; "),
})

export async function saveProfile(workspace: Workspace, profile: OrganisationProfile) {
  const { tx, access } = workspace
  const changes = findChanges(
    PROFILE_LABELS,
    describe(profileOf(access.organisation)),
    describe(profile)
  )
  if (changes.length === 0) return
  const before = profileOf(access.organisation)
  if (
    profile.legalName !== before.legalName ||
    profile.pan !== before.pan ||
    writeAddress(profile.address) !== writeAddress(before.address)
  )
    refuseWhenLocked(access, "legalName")
  await tx
    .update(organisations)
    .set({ profile })
    .where(eq(organisations.id, access.organisation.id))
  await record(workspace, "changed", changes)
}

export async function saveDivisionTypes(workspace: Workspace, names: string[]) {
  const { tx, access } = workspace
  const changes = findChanges(
    { names: "Division types" },
    { names: access.organisation.divisionTypes.join(", ") },
    { names: names.join(", ") }
  )
  if (changes.length === 0) return
  await tx
    .update(organisations)
    .set({ divisionTypes: names })
    .where(eq(organisations.id, access.organisation.id))
  await record(workspace, "divisions", changes)
}

/** Nobody but the owners can go in while it is off. Everything in it stays as it is. */
export async function setOrganisationActive(workspace: Workspace, active: boolean) {
  const { tx, access } = workspace
  // A right alone is not enough, because it would lock its own holder out.
  if (!access.isOwner) throw notAllowed()
  if ((access.organisation.closedAt === null) === active) return
  await tx
    .update(organisations)
    .set({ closedAt: active ? null : new Date() })
    .where(eq(organisations.id, access.organisation.id))
  await record(workspace, active ? "on" : "off")
}

const record = (
  workspace: Workspace,
  what: "changed" | "divisions" | "on" | "off",
  changes?: ReturnType<typeof findChanges>
) =>
  recordHistory(workspace, {
    action: `organisation.${what}`,
    entityType: "organisation",
    entityId: workspace.access.organisation.id,
    label: workspace.access.organisation.name,
    changes,
  })

// ---------- Units and work locations ----------

export type Place = typeof places.$inferSelect & { branch: string | null }

export async function listPlaces(
  { tx, access }: Workspace,
  request: { kind?: PlaceKind | null; onlyOpen?: boolean | null }
): Promise<Place[]> {
  const rows = await tx
    .select({ place: places, branch: branches.name })
    .from(places)
    .leftJoin(branches, eq(branches.id, places.branchId))
    .where(
      and(
        eq(places.orgId, access.organisation.id),
        request.kind ? eq(places.kind, request.kind) : undefined,
        request.onlyOpen ? isNull(places.closedAt) : undefined
      )
    )
    .orderBy(asc(places.name))
    .limit(500)
  return rows.map(({ place, branch }) => ({ ...place, branch }))
}

const PLACE_LABELS = {
  name: "Name",
  branch: "Branch",
  division: "Division type",
  phone: "Phone",
  email: "Email",
  address: "Address",
}
const describePlace = (place: PlaceValues, branch: string | undefined) => ({
  ...place,
  branch,
  address: writeAddress(place.address),
})

/** Leave the id out to add one. */
export async function savePlace(
  workspace: Workspace,
  id: string | null,
  values: PlaceValues
): Promise<string> {
  const { tx, access } = workspace
  if (!access.canEverywhere(id ? "branch.edit" : "branch.add")) throw notAllowed()
  const before = id ? await lockPlace(workspace, id) : null
  if (before && before.kind !== values.kind)
    throw new AppError("INVALID", "A unit cannot become a work location.")
  if (values.division && !access.organisation.divisionTypes.includes(values.division))
    throw new AppError("INVALID", "Choose a division type from the list.", "division")
  const branch = values.branchId
    ? await findBranch(workspace, values.branchId, true)
    : null
  try {
    const [after] = before
      ? await tx.update(places).set(values).where(eq(places.id, before.id)).returning()
      : await tx
          .insert(places)
          .values({ ...values, orgId: access.organisation.id })
          .returning()
    const old = before && {
      ...before,
      branch: access.branches.find((one) => one.id === before.branchId)?.name,
      address: writeAddress(before.address),
    }
    const changes = findChanges(
      PLACE_LABELS,
      old ?? {},
      describePlace(values, branch?.name)
    )
    if (changes.length > 0)
      await recordHistory(workspace, {
        action: `${values.kind}.${before ? "changed" : "added"}`,
        entityType: "place",
        entityId: after.id,
        label: after.name,
        branchId: after.branchId,
        changes,
      })
    return after.id
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "There is already one with this name.", "name")
  }
}

export async function setPlaceClosed(workspace: Workspace, id: string, closed: boolean) {
  const place = await lockPlace(workspace, id)
  if ((place.closedAt !== null) === closed) return
  await workspace.tx
    .update(places)
    .set({ closedAt: closed ? new Date() : null })
    .where(eq(places.id, id))
  await recordHistory(workspace, {
    action: `${place.kind}.${closed ? "closed" : "reopened"}`,
    entityType: "place",
    entityId: id,
    label: place.name,
    branchId: place.branchId,
  })
}

async function lockPlace({ tx, access }: Workspace, id: string) {
  const [place] = await tx
    .select()
    .from(places)
    .where(and(eq(places.orgId, access.organisation.id), eq(places.id, id)))
    .for("update")
  if (!place) throw notFound("The place")
  return place
}

/** Where the goods of an order go, as it is printed. */
export async function findShipTo({ tx, access }: Workspace, id: string): Promise<string> {
  const [place] = await tx
    .select()
    .from(places)
    .where(
      and(
        eq(places.orgId, access.organisation.id),
        eq(places.id, id),
        eq(places.kind, "unit"),
        isNull(places.closedAt)
      )
    )
  if (!place)
    throw new AppError("INVALID", "This unit is closed. Choose another one.", "shipToId")
  const state = place.address.stateCode ? stateName(place.address.stateCode) : ""
  return [place.name, ...addressLines(place.address, state)].join("\n")
}
