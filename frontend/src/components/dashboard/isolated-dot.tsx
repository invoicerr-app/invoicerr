/** A recharts `dot` renderer that marks only the points with no neighbour to draw a segment to (the
 *  expected series in December, the collected one in January): without it they are invisible. */
export function isolatedDot<T>(data: T[], key: keyof T, color: string) {
  return ({ cx, cy, index }: { cx?: number; cy?: number | null; index?: number }) => {
    const has = (at: number) => data[at]?.[key] != null
    const isolated = index !== undefined && has(index) && !has(index - 1) && !has(index + 1)
    if (!isolated || cx === undefined || cy == null) return <g key={index} />
    return <circle key={index} data-isolated-dot={String(key)} cx={cx} cy={cy} r={3.5} fill={color} />
  }
}
