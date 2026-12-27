import { z } from "zod"

/**
 * Details about an employee that only some companies need. Each company chooses which of them it
 * asks for. They are stored together, encrypted, and seen only by HR and the person.
 */
export type FieldKind = "text" | "long" | "date" | "number" | "email" | "phone" | "choice"
export type ExtraField = {
  key: string
  label: string
  kind: FieldKind
  choices?: readonly string[]
}

const field = (key: string, label: string, kind: FieldKind = "text"): ExtraField => ({
  key,
  label,
  kind,
})
const choice = (key: string, label: string, choices: readonly string[]): ExtraField => ({
  key,
  label,
  kind: "choice",
  choices,
})

export const FIELD_GROUPS: { title: string; fields: ExtraField[] }[] = [
  {
    title: "Personal",
    fields: [
      choice("gender", "Gender", ["Female", "Male", "Other"]),
      choice("maritalStatus", "Marital status", [
        "Single",
        "Married",
        "Widowed",
        "Divorced",
      ]),
      field("marriageDate", "Marriage date", "date"),
      choice("bloodGroup", "Blood group", [
        "A+",
        "A-",
        "B+",
        "B-",
        "AB+",
        "AB-",
        "O+",
        "O-",
      ]),
      field("placeOfBirth", "Place of birth"),
      field("birthDistrict", "Birth district"),
      field("birthState", "Birth state"),
      field("nationality", "Nationality"),
      field("motherTongue", "Mother tongue"),
      field("languages", "Languages known"),
      field("religion", "Religion"),
      field("community", "Community"),
    ],
  },
  {
    title: "Family",
    fields: [
      field("fatherName", "Father's name"),
      field("motherName", "Mother's name"),
      field("spouseName", "Husband's or wife's name"),
      field("children", "Children", "number"),
      field("family", "Family information", "long"),
      field("nomineeName", "Nominee"),
      field("nomineeRelation", "Nominee's relation"),
    ],
  },
  {
    title: "Contact",
    fields: [
      field("personalEmail", "Personal email", "email"),
      field("otherPhone", "Second phone", "phone"),
      field("contactAddress", "Contact address", "long"),
      field("permanentAddress", "Permanent address", "long"),
      field("emergencyRelation", "Emergency contact's relation"),
      field("secondContactName", "Second emergency contact"),
      field("secondContactPhone", "Second contact's phone", "phone"),
    ],
  },
  {
    title: "Identity documents",
    fields: [
      field("passportNo", "Passport number"),
      field("passportUntil", "Passport valid until", "date"),
      field("passportPlace", "Passport issued at"),
      field("licenceNo", "Driving licence number"),
      field("licenceUntil", "Licence valid until", "date"),
      field("voterId", "Voter ID"),
      field("rationCard", "Ration card number"),
    ],
  },
  {
    title: "Health and body",
    fields: [
      field("height", "Height in cm", "number"),
      field("weight", "Weight in kg", "number"),
      field("mark1", "Identification mark 1"),
      field("mark2", "Identification mark 2"),
      field("disability", "Disability"),
      field("medical", "Health conditions", "long"),
      field("allergies", "Allergies"),
    ],
  },
  {
    title: "Education and experience",
    fields: [
      field("qualification", "Highest qualification"),
      field("subject", "Main subject"),
      field("institution", "School or college"),
      field("passedIn", "Year of passing", "number"),
      field("previousEmployer", "Previous employer"),
      field("previousJob", "Previous job title"),
      field("experienceYears", "Years of experience", "number"),
      field("referenceName", "Reference"),
      field("referencePhone", "Reference's phone", "phone"),
    ],
  },
  {
    title: "Interests and other",
    fields: [
      field("activities", "Extra curricular activities", "long"),
      field("hobbies", "Hobbies"),
      field("sports", "Sports"),
      field("awards", "Awards"),
      field("vehicleNo", "Vehicle number"),
      field("special", "Other special information", "long"),
    ],
  },
]

export const EXTRA_FIELDS: ExtraField[] = FIELD_GROUPS.flatMap((group) => group.fields)
const BY_KEY = new Map(EXTRA_FIELDS.map((entry) => [entry.key, entry]))
export const extraField = (key: string): ExtraField | undefined => BY_KEY.get(key)

/** The groups with only the fields named, without the groups that are then empty. */
export const groupsWith = (keys: readonly string[]) =>
  FIELD_GROUPS.map(({ title, fields }) => ({
    title,
    fields: fields.filter((entry) => keys.includes(entry.key)),
  })).filter((group) => group.fields.length > 0)

/** Empty is always allowed. */
export function valueSchema({ kind, choices }: ExtraField) {
  const most = kind === "long" ? 500 : 100
  const text = z.string().trim().max(most, `Use ${most} characters at most.`)
  const fits = (test: (value: string) => boolean, message: string) =>
    text.refine((value) => value === "" || test(value), message)
  if (kind === "date")
    return fits((value) => z.iso.date().safeParse(value).success, "Choose a date.")
  if (kind === "number")
    return fits((value) => /^\d{1,4}$/.test(value), "Enter a whole number.")
  if (kind === "email")
    return fits((value) => z.email().safeParse(value).success, "Enter an email address.")
  if (kind === "phone")
    return fits((value) => /^[+\d][\d\s-]{5,18}$/.test(value), "Enter a phone number.")
  if (kind === "choice")
    return fits((value) => choices!.includes(value), "Choose from the list.")
  return text
}

export const fieldKeysSchema = z
  .array(z.string().refine((key) => BY_KEY.has(key), "There is no such field."))
  .max(EXTRA_FIELDS.length)
  .transform((keys) =>
    EXTRA_FIELDS.map((entry) => entry.key).filter((key) => keys.includes(key))
  )

export type FieldValue = { key: string; value: string }
export const fieldValuesSchema = z
  .array(z.object({ key: z.string(), value: z.string() }))
  .max(EXTRA_FIELDS.length)
  .transform((entries, context) =>
    entries.map(({ key, value }) => {
      const known = BY_KEY.get(key)
      const result = known && valueSchema(known).safeParse(value)
      if (result?.success) return { key, value: result.data }
      context.addIssue({
        code: "custom",
        path: [key],
        message: result ? result.error.issues[0].message : "There is no such field.",
      })
      return { key, value: "" }
    })
  )
