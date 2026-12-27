/** Pictures of a company: on its papers, in emails and in the app. */

export const IMAGE_KINDS = [
  "logo",
  "wideLogo",
  "letterheadTop",
  "letterheadBottom",
  "signature",
] as const
export type ImageKind = (typeof IMAGE_KINDS)[number]

export const IMAGES: Record<
  ImageKind,
  { label: string; hint: string; width: number; height: number }
> = {
  logo: {
    label: "Square logo",
    hint: "In the menu, in emails and on papers. Best as a square.",
    width: 512,
    height: 512,
  },
  wideLogo: {
    label: "Wide logo",
    hint: "Used on papers instead of the square one. About three times as wide as high.",
    width: 900,
    height: 300,
  },
  letterheadTop: {
    label: "Letterhead, top",
    hint: "Across the top of papers, instead of the colored band. About eight times as wide as high.",
    width: 1600,
    height: 300,
  },
  letterheadBottom: {
    label: "Letterhead, bottom",
    hint: "Across the bottom of papers. About eight times as wide as high.",
    width: 1600,
    height: 300,
  },
  signature: {
    label: "Signature",
    hint: "Dark ink on white paper works best. Kept encrypted.",
    width: 700,
    height: 280,
  },
}

export const IMAGE_TYPES = ["image/png", "image/jpeg"] as const
export const LARGEST_IMAGE = 2_000_000

export type ImageFacts = {
  kind: ImageKind
  /** Changes with every new picture, so that browsers never show an old one. */
  version: string
  width: number
  height: number
}
