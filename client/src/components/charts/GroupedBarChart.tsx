import { useTheme } from '../../lib/theme'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts'
import { SERIES_COLORS, CHART, tooltipStyle } from './chartTheme'

export interface GroupedSeries { key: string; label: string; color?: string }

/** Bars side by side for each step of the x axis (things that are counted separately, not parts of one total). */
export function GroupedBarChart({ data, xKey, series, height = 260 }: { data: Array<Record<string, string | number>>; xKey: string; series: GroupedSeries[]; height?: number }) {
  useTheme() // redraw with the new colours when the theme changes
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} barGap={2} barCategoryGap="22%">
        <CartesianGrid stroke={CHART.grid} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey={xKey} stroke={CHART.axis} fontSize={12} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={12} />
        <YAxis stroke={CHART.axis} fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip {...tooltipStyle()} cursor={{ fill: CHART.grid, fillOpacity: 0.35 }} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color ?? SERIES_COLORS[i % SERIES_COLORS.length]} radius={[2, 2, 0, 0]} maxBarSize={28} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  )
}
