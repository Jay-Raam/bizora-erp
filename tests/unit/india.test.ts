import { expect, it } from "vitest"
import { gstinCheckCharacter, isValidGstin } from "@/shared/india"
import { branchSchema, toSlug } from "@/shared/organisation/organisation.schema"

it("accepts a real GSTIN and notices one wrong character", () => {
  expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true)
  expect(isValidGstin("27AAPFU0939F1ZW")).toBe(false)
  expect(isValidGstin("27AAPFU0993F1ZV")).toBe(false)
})
it("refuses a GSTIN from another state", () => {
  const branch = {
    name: "Chennai",
    code: "chn",
    stateCode: "33",
    gstin: "27AAPFU0939F1ZV",
    address: "",
    phone: "",
    contact: "",
  }
  expect(branchSchema.safeParse(branch).error?.issues[0].path).toEqual(["gstin"])
  const right = "33AAPFU0939F1Z"
  expect(
    branchSchema.parse({ ...branch, gstin: right + gstinCheckCharacter(right) }).code
  ).toBe("CHN")
})
it("makes safe page addresses", () => {
  expect(toSlug("  Meenakshi Textiles & Co. ")).toBe("meenakshi-textiles-co")
  expect(toSlug("All")).toBe("all-1")
  expect(toSlug("சென்னை")).toBe("place-1")
})
