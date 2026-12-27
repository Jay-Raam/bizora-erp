"use client"

import {
  Bar,
  ComposedChart,
  Line,
  ReferenceLine,
  YAxis,
  XAxis,
  CartesianGrid,
} from "recharts"
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatDayMonth } from "@/shared/dates"
import { formatMoney, formatMoneyShort } from "@/shared/money"
import type { MoneyWeek } from "./home-screen"

const chartConfig = {
  moneyIn: { label: "Money in", color: "var(--money-in)" },
  moneyOut: { label: "Money out", color: "var(--money-out)" },
  balance: { label: "Bank balance", color: "var(--foreground)" },
} satisfies ChartConfig

const Y_AXIS_WIDTH = 52

/** Money in above the line, money out below it, and the bank balance across. */
export function MoneyAheadChart({
  weeks,
  selected,
  onSelect,
}: {
  weeks: MoneyWeek[]
  selected: number
  onSelect: (index: number) => void
}) {
  const data = weeks.map((week, index) => ({
    index,
    moneyIn: week.moneyIn,
    moneyOut: -week.moneyOut,
    balance: week.balance,
  }))

  // Worked out from the click itself, because a first tap on a phone has no hovered week yet.
  function selectWeekAt(event: React.MouseEvent<HTMLDivElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientX - left - Y_AXIS_WIDTH) / (width - Y_AXIS_WIDTH)
    const index = Math.floor(fraction * weeks.length)
    if (weeks[index]) onSelect(index)
  }

  return (
    <figure aria-label="Money in, money out and bank balance for each week">
      <Legend />
      <ChartContainer
        config={chartConfig}
        className="aspect-auto h-64 w-full cursor-pointer md:h-80"
        onClick={selectWeekAt}
      >
        <ComposedChart
          data={data}
          stackOffset="sign"
          margin={{ top: 12, right: 0, bottom: 4, left: 0 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis dataKey="index" hide />
          <YAxis
            width={Y_AXIS_WIDTH}
            tickLine={false}
            axisLine={false}
            tickCount={6}
            tickFormatter={(value: number) => formatMoneyShort(Math.abs(value))}
          />
          <ReferenceLine y={0} stroke="var(--foreground)" strokeOpacity={0.35} />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", opacity: 0.7 }}
            content={({ active, payload }) => {
              const week = active
                ? weeks[Number(payload?.[0]?.payload?.index)]
                : undefined
              return week ? <WeekTooltip week={week} /> : null
            }}
          />
          <Bar
            dataKey="moneyIn"
            stackId="flow"
            fill="var(--color-moneyIn)"
            radius={[4, 4, 0, 0]}
            maxBarSize={44}
            isAnimationActive={false}
          />
          <Bar
            dataKey="moneyOut"
            stackId="flow"
            fill="var(--color-moneyOut)"
            radius={[4, 4, 0, 0]}
            maxBarSize={44}
            isAnimationActive={false}
          />
          <Line
            dataKey="balance"
            type="monotone"
            stroke="var(--color-balance)"
            strokeWidth={2}
            dot={{
              r: 4,
              fill: "var(--color-balance)",
              stroke: "var(--background)",
              strokeWidth: 2,
            }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>

      {/* The week labels are also the controls, so the chart works from the keyboard. */}
      <ToggleGroup
        type="single"
        spacing={1}
        value={String(selected)}
        onValueChange={(value) => value && onSelect(Number(value))}
        aria-label="Choose a week"
        className="flex w-full"
        style={{ paddingLeft: Y_AXIS_WIDTH }}
      >
        {weeks.map((week, index) => (
          <ToggleGroupItem
            key={week.start}
            value={String(index)}
            aria-label={`Week of ${formatDayMonth(week.start)}`}
            className="h-auto min-w-0 flex-1 flex-col gap-0 rounded-lg px-0 py-1.5 text-xs font-normal text-muted-foreground data-[state=on]:bg-foreground data-[state=on]:text-background sm:text-sm"
          >
            {index === 0 ? (
              <span className="py-2 leading-none sm:py-0 sm:leading-5">
                <span className="sm:hidden">Now</span>
                <span className="hidden sm:inline">This week</span>
              </span>
            ) : (
              <span className="flex flex-col leading-tight sm:flex-row sm:gap-1 sm:leading-5">
                <span>{formatDayMonth(week.start).split(" ")[0]}</span>
                <span>{formatDayMonth(week.start).split(" ")[1]}</span>
              </span>
            )}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </figure>
  )
}

function Legend() {
  return (
    <figcaption className="mb-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
      <span className="flex items-center gap-2">
        <span className="size-2.5 rounded-sm bg-money-in" /> Money in
      </span>
      <span className="flex items-center gap-2">
        <span className="size-2.5 rounded-sm bg-money-out" /> Money out
      </span>
      <span className="flex items-center gap-2">
        <span className="h-0.5 w-4 rounded-full bg-foreground" /> Bank balance
      </span>
    </figcaption>
  )
}

function WeekTooltip({ week }: { week: MoneyWeek }) {
  const rows = [
    { label: "Money in", value: week.moneyIn, mark: "bg-money-in" },
    { label: "Money out", value: week.moneyOut, mark: "bg-money-out" },
    { label: "Bank balance", value: week.balance, mark: "bg-foreground" },
  ]
  return (
    <div className="grid min-w-52 gap-1.5 rounded-lg border bg-popover px-3 py-2.5 text-xs text-popover-foreground shadow-lg">
      <p className="font-medium">
        {formatDayMonth(week.start)} to {formatDayMonth(week.end)}
      </p>
      {rows.map((row) => (
        <p key={row.label} className="flex items-center gap-2">
          <span className={`size-2.5 rounded-sm ${row.mark}`} />
          <span className="text-muted-foreground">{row.label}</span>
          <span className="ml-auto pl-4 font-medium">{formatMoney(row.value)}</span>
        </p>
      ))}
    </div>
  )
}
