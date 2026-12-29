const DAY = 24 * 60

/** 1500 becomes "1 day 1 h". */
export function describeMinutes(minutes: number): string {
  const days = Math.floor(minutes / DAY)
  const parts = [
    days > 0 && `${days} ${days === 1 ? "day" : "days"}`,
    Math.floor((minutes % DAY) / 60) > 0 && `${Math.floor((minutes % DAY) / 60)} h`,
    minutes % 60 > 0 && `${minutes % 60} min`,
  ]
  return parts.filter(Boolean).join(" ") || "0 min"
}
