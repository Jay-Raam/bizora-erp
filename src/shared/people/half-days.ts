/** Leave and attendance are counted in half days, so that no fraction is ever rounded. */
export type HalfDays = number

/** 3 becomes "1.5 days", and 1 becomes "half a day". */
export function formatDays(halfDays: HalfDays): string {
  if (halfDays === 1) return "half a day"
  const days = halfDays / 2
  return `${days} ${Math.abs(days) === 1 ? "day" : "days"}`
}
