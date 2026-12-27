import { z } from "zod"
import { STATES } from "../india"
import { percentText } from "../typed-numbers"

export const ORGANISATION_TYPES = [
  "Private limited company",
  "Public limited company",
  "One person company",
  "Limited liability partnership",
  "Partnership",
  "Sole proprietorship",
  "Hindu undivided family",
  "Trust",
  "Society",
  "Educational institution",
  "Government body",
  "Other",
] as const

const text = (most = 100) =>
  z.string().trim().max(most, `Use ${most} characters at most.`)
/** Empty, or in the right form. */
const like = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .refine((value) => value === "" || pattern.test(value), message)
export const phone = z
  .string()
  .trim()
  .refine(
    (value) => value === "" || /^[+\d][\d\s-]{5,18}$/.test(value),
    "Enter a phone number."
  )
const email = z
  .string()
  .trim()
  .toLowerCase()
  .refine(
    (value) => value === "" || z.email().safeParse(value).success,
    "Enter an email address."
  )
const state = z
  .string()
  .refine(
    (code) => code === "" || STATES.some((one) => one.code === code),
    "Choose a state."
  )

export const addressSchema = z.object({
  door: text(40),
  line1: text(120),
  line2: text(120),
  area: text(80),
  city: text(80),
  district: text(80),
  stateCode: state,
  country: text(60),
  pin: like(/^[A-Z0-9 -]{3,10}$/, "Enter the PIN code."),
})
export type Address = z.infer<typeof addressSchema>

const contactSchema = z.object({
  name: text().min(1, "Enter the name."),
  designation: text(),
  mobile: phone,
  email,
})
const directorSchema = z.object({
  name: text().min(1, "Enter the name."),
  position: text(),
  /** In hundredths of a percent, so 33.33 is 3333. */
  share: z
    .number("Enter the share.")
    .int()
    .min(0, "0 or more.")
    .max(10_000, "100 at most."),
})

const fields = {
  legalName: text(150),
  code: like(/^[A-Z0-9-]{2,15}$/, "Use 2 to 15 letters or numbers."),
  type: z.enum(["", ...ORGANISATION_TYPES], "Choose the type."),
  industry: text(80),
  establishedOn: z.union([z.literal(""), z.iso.date("Choose a date.")]),
  website: z
    .string()
    .trim()
    .max(150, "Use 150 characters at most.")
    .refine(
      (value) => value === "" || /^https?:\/\/[^\s]+\.[^\s]+$/.test(value),
      "Start with https://"
    ),
  email,
  mobile: phone,
  landline: phone,
  address: addressSchema,
  pan: like(/^[A-Z]{5}\d{4}[A-Z]$/, "A PAN looks like ABCDE1234F."),
  tan: like(/^[A-Z]{4}\d{5}[A-Z]$/, "A TAN looks like ABCD12345E."),
  msme: like(/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/, "It looks like UDYAM-TN-00-1234567."),
  pf: text(40),
  esi: text(40),
  contacts: z.array(contactSchema).max(20, "20 people at most."),
  notes: text(1000),
}
const sharesFit = {
  path: ["directors"],
  message: "The shares are more than 100% together.",
}

/** Everything about a company that no invoice needs. All of it can stay empty. */
export const profileSchema = z
  .object({ ...fields, directors: z.array(directorSchema).max(30, "30 people at most.") })
  .refine(
    ({ directors }) => directors.reduce((sum, one) => sum + one.share, 0) <= 10_000,
    sharesFit
  )
export type OrganisationProfile = z.infer<typeof profileSchema>

/** What the form holds: the share of a director is typed as "33.33". */
export const profileFormSchema = z
  .object({
    ...fields,
    directors: z
      .array(directorSchema.extend({ share: percentText }))
      .max(30, "30 people at most."),
  })
  .refine(
    ({ directors }) => directors.reduce((sum, one) => sum + one.share, 0) <= 10_000,
    sharesFit
  )
export type ProfileFormInput = z.input<typeof profileFormSchema>
export const toProfileForm = (profile: OrganisationProfile): ProfileFormInput => ({
  ...profile,
  directors: profile.directors.map((one) => ({ ...one, share: String(one.share / 100) })),
})

export const EMPTY_PROFILE: OrganisationProfile = {
  legalName: "",
  code: "",
  type: "",
  industry: "",
  establishedOn: "",
  website: "",
  email: "",
  mobile: "",
  landline: "",
  address: {
    door: "",
    line1: "",
    line2: "",
    area: "",
    city: "",
    district: "",
    stateCode: "",
    country: "India",
    pin: "",
  },
  pan: "",
  tan: "",
  msme: "",
  pf: "",
  esi: "",
  contacts: [],
  directors: [],
  notes: "",
}

export const divisionTypesSchema = z
  .array(text(60).min(2, "Enter a name."))
  .max(50, "50 at most.")
  .refine(
    (names) => new Set(names.map((name) => name.toLowerCase())).size === names.length,
    "Each name can be there only once."
  )

/** Units are parts of a branch, such as a workshop. Work locations are where employees go. */
export const PLACE_KINDS = ["unit", "location"] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]

export const placeSchema = z
  .object({
    kind: z.enum(PLACE_KINDS),
    name: text(80).min(2, "Enter a name."),
    /** A unit always belongs to a branch. */
    branchId: z
      .union([z.literal(""), z.uuid()])
      .nullable()
      .transform((id) => id || null),
    division: text(60),
    phone,
    email,
    address: addressSchema,
  })
  .refine(({ kind, branchId }) => kind === "location" || branchId !== null, {
    path: ["branchId"],
    message: "Choose a branch.",
  })
export type PlaceValues = z.infer<typeof placeSchema>

/** An address as it is written on a letter. */
export const addressLines = (address: Address, stateName: string): string[] =>
  [
    [address.door, address.line1].filter(Boolean).join(", "),
    address.line2,
    address.area,
    [address.city, address.district].filter(Boolean).join(", "),
    [stateName, address.pin].filter(Boolean).join(" "),
    address.country === "India" ? "" : address.country,
  ].filter(Boolean)
