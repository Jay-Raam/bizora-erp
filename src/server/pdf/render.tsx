"use no memo"

import "server-only"
import path from "node:path"
import { Document, Font, renderToBuffer } from "@react-pdf/renderer"
import { APP_NAME } from "@/shared/app"

/**
 * Makes PDFs on the server. The fonts are Noto Sans, which has ₹ and the letters of Tamil and Hindi.
 * Each file holds one alphabet, and a text takes every letter from the first that has it.
 */
export const FONTS = ["Latin", "LatinMore", "Tamil", "Hindi"]
const FILES = ["latin", "latin-ext", "tamil", "devanagari"]

let isReady = false
function prepareFonts() {
  if (isReady) return
  const folder = path.join(process.cwd(), "src/server/pdf/fonts")
  FONTS.forEach((family, index) =>
    Font.register({
      family,
      fonts: [400, 600].map((fontWeight) => ({
        src: path.join(folder, `noto-sans-${FILES[index]}-${fontWeight}.ttf`),
        fontWeight,
      })),
    })
  )
  // Names and numbers must not be cut with a hyphen.
  Font.registerHyphenationCallback((word) => [word])
  isReady = true
}

export async function renderPdf(
  about: { title: string; author: string },
  pages: React.ReactElement
): Promise<Buffer> {
  prepareFonts()
  return renderToBuffer(
    <Document
      title={about.title}
      author={about.author}
      creator={APP_NAME}
      producer={APP_NAME}
    >
      {pages}
    </Document>
  )
}
