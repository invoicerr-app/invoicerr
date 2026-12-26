import type { TFunction } from "i18next"

/**
 * Declared document actions that would leave the instance and are only simulated in demo mode
 * (`backend/src/modules/demo/demo-blocked.ts`): they stay usable, and the UI says that nothing is
 * really sent. The server is what guarantees it.
 */
const DEMO_SIMULATED_ACTION_IDS = new Set(["send"])

export function isDemoSimulatedAction(actionId: string, demoMode: boolean): boolean {
  return demoMode && DEMO_SIMULATED_ACTION_IDS.has(actionId)
}

export function demoSimulatedNote(t: TFunction, simulated: boolean): string | undefined {
  return simulated ? t("demo.simulatedSend", "Demo: nothing is really sent.") : undefined
}

/** The one wording every control disabled by demo mode shows; `undefined` when it is not blocked. */
export function demoDisabledTooltip(t: TFunction, blocked: boolean): string | undefined {
  return blocked ? t("demo.disabledTooltip", "Disabled in this demo.") : undefined
}
