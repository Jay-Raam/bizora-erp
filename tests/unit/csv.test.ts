import { expect, it } from "vitest"
import { toCsv } from "@/shared/csv"

it("stops spreadsheet formulas from running", () => {
  expect(toCsv(["Name"], [["=1+1"], ["@cmd"], ["-5"]])).toBe(
    "Name\r\n'=1+1\r\n'@cmd\r\n'-5"
  )
})
it("quotes commas and quotes, and keeps real numbers", () => {
  expect(toCsv(["A", "B"], [['Raga, "Main"', -5]])).toBe('A,B\r\n"Raga, ""Main""",-5')
})
