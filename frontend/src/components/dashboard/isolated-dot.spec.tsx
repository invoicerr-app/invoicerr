import { render } from "@testing-library/react"
import { Line, LineChart } from "recharts"
import { describe, expect, it } from "vitest"

import { isolatedDot } from "./isolated-dot"

function dots(values: (number | null)[]) {
  const data = values.map((expected) => ({ expected }))
  const { container } = render(
    <LineChart width={300} height={100} data={data}>
      <Line dataKey="expected" isAnimationActive={false} dot={isolatedDot(data, "expected", "red")} />
    </LineChart>,
  )
  return container.querySelectorAll("[data-isolated-dot]")
}

describe("isolatedDot", () => {
  it("draws a series that has a single point, as the expected amount does in December", () => {
    expect(dots([null, null, 120])).toHaveLength(1)
  })

  it("adds no dot to points a segment already joins", () => {
    expect(dots([null, 80, 120])).toHaveLength(0)
  })
})
