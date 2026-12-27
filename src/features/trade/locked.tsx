/** What of an issued order or bill may still change. The server decides, and checks again. */
export type EditLevel = "all" | "rates" | "paper" | "notes"

/** Turns off everything inside, without changing how it is laid out. */
export function Locked({ when, children }: { when: boolean; children: React.ReactNode }) {
  return (
    <fieldset disabled={when} className="contents">
      {children}
    </fieldset>
  )
}
