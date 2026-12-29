import { describe, expect, it } from "vitest"

import { isDemoSimulatedAction } from "./demo-actions"

describe("isDemoSimulatedAction", () => {
  it("simulates the outbound send in demo mode", () => {
    expect(isDemoSimulatedAction("send", true)).toBe(true)
  })

  it("leaves send alone outside demo mode", () => {
    expect(isDemoSimulatedAction("send", false)).toBe(false)
  })

  it.each(["validate", "record-payment", "save-draft", "download-xml", "delete"])(
    "leaves the local action %s real in demo mode",
    (actionId) => {
      expect(isDemoSimulatedAction(actionId, true)).toBe(false)
    },
  )
})
