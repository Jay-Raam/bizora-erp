/** Gives the person a file that was made in the browser. */
export function download(
  name: string,
  content: string,
  type: "text/csv" | "text/plain" | "application/json"
) {
  // The first character tells Excel that the file is UTF-8, so that ₹ and names look right.
  const parts = type === "text/csv" ? ["\uFEFF", content] : [content]
  saveBlob(name, new Blob(parts, { type }))
}

export function saveBlob(name: string, content: Blob) {
  const url = URL.createObjectURL(content)
  const link = Object.assign(document.createElement("a"), { href: url, download: name })
  link.click()
  URL.revokeObjectURL(url)
}

/** "Sales by item" of December becomes "sales-by-item-2026-12-01-2026-12-31". */
export const fileName = (...parts: string[]) =>
  parts
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
