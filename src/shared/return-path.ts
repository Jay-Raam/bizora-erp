/** A page of this app that somebody may be sent back to. Anything else is dropped. */
const INSIDE = /^\/(o|organisations|security|admin)(\/[^?#]*)?(\?[^#]*)?$/

export function returnPath(value: string | null | undefined): string | null {
  // "//" and "\" lead to another site in a browser, whatever follows.
  if (!value || value.startsWith("//") || value.includes("\\")) return null
  return INSIDE.test(value) ? value : null
}

/** The last page somebody worked on, in this browser. */
export const LAST_PLACE_COOKIE = "keel-last"
