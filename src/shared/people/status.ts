import type { IsoDate } from "../dates"

export const EMPLOYEE_STATUS = {
  upcoming: "Joins soon",
  probation: "Probation",
  active: "Active",
  notice: "On notice",
  left: "Left",
} as const
export type EmployeeStatus = keyof typeof EMPLOYEE_STATUS

/** Follows from the dates, so it is never out of step with them. */
export function employeeStatus(
  employee: { joinedOn: IsoDate; confirmedOn?: IsoDate | null; lastDay?: IsoDate | null },
  today: IsoDate
): EmployeeStatus {
  if (employee.lastDay && employee.lastDay < today) return "left"
  if (employee.lastDay) return "notice"
  if (employee.joinedOn > today) return "upcoming"
  return employee.confirmedOn ? "active" : "probation"
}
