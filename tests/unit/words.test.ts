import { describe, expect, it } from "vitest"
import { makeFilter, readWord } from "@/shared/chat/words"

const own = (...words: string[]) => makeFilter({ isOn: true, usesStarter: false, words })
const starter = makeFilter({ isOn: true, usesStarter: true, words: [] })

describe("unwanted words", () => {
  it("are found as they are, and with the usual tricks", () => {
    const { find } = own("bad", "stupid*")
    for (const text of [
      "bad",
      "That is BAD!",
      "baaaad",
      "b.a.d",
      "b-a-d",
      "b a d",
      "so b a d again",
      "b4d",
      "b@d",
      "ba\u200bd",
      "bád",
      "(bad)",
      "not-bad",
      "Stupidity",
      "s.t.u.p.i.d.l.y",
      "stup!d",
      "st**id",
    ])
      expect(find(text), text).not.toBeNull()
  })

  it("are not seen where there are none", () => {
    const { find } = own("bad", "ass", "stupid*")
    for (const text of [
      "badge",
      "Sindbad",
      "as",
      "class",
      "pass the glass",
      "I am at a shop",
      "455",
      "Rate 1,455.00 for 4 pieces",
      "b",
      "a b",
      "ba da",
      "stu pid",
      "https://example.com/badges",
      "",
    ])
      expect(find(text), text).toBeNull()
  })

  it("of the starting list cover Tamil, and leave daily words alone", () => {
    for (const text of [
      "டேய் ஓத்தா",
      "punda",
      "PUNDAIYA",
      "thevdiya paiya",
      "sh!t",
      "f**k",
    ])
      expect(starter.find(text), text).not.toBeNull()
    for (const text of [
      "வணக்கம், நாளை வாருங்கள்",
      "நாய் வந்தது",
      "Suni from Sunni street",
      "Shift starts at 9",
      "Shitole & Sons, Pune",
      "The mail is from Otto",
      "Assessment of class A goods",
      "Scunthorpe",
      "Pundalik Traders",
      "Mairung branch",
    ])
      expect(starter.find(text), text).toBeNull()
  })

  it("become stars, and the rest stays as it was", () => {
    const { hide } = own("bad", "get lost")
    expect(hide("A bad,  bad day\nand b.a.d. luck")).toBe("A ***,  *** day\nand *** luck")
    expect(hide("Please get   lost now")).toBe("Please *** now")
    expect(hide("Nothing here")).toBe("Nothing here")
  })

  it("can be switched off", () => {
    const off = makeFilter({ isOn: false, usesStarter: true, words: ["bad"] })
    expect(off.find("bad")).toBeNull()
    expect(off.hide("bad")).toBe("bad")
  })

  it("are cleaned when the owner adds them", () => {
    expect(readWord("  BAD ")).toBe("bad")
    expect(readWord("Stupid*")).toBe("stupid*")
    expect(readWord("Get  lost")).toBe("get lost")
    expect(readWord("மயிரு")).toBe("மயிரு")
    for (const wrong of ["", "a", "*", "12", "x".repeat(41), "one two three four five"])
      expect(readWord(wrong), wrong).toBe("")
  })

  it("do not slow a long chat down", () => {
    const words = Array.from(
      { length: 500 },
      (_, index) =>
        `w${String.fromCharCode(97 + (index % 26))}${"abcdefghij"[index % 10]}${"klmnopqrst"[Math.floor(index / 50)]}x`
    )
    const filter = makeFilter({ isOn: true, usesStarter: true, words })
    const text = "The new rate for cotton is ready and will be sent today. ".repeat(20)
    const start = performance.now()
    for (let count = 0; count < 50; count++) filter.hide(text)
    expect(performance.now() - start).toBeLessThan(1_000)
  })
})
