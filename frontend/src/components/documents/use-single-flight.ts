import { useRef } from "react"

/** Drops a call made while the previous one is still running. A ref, not a pending state: the second
 *  click of a double click arrives before the render that would disable the button. */
export function useSingleFlight<Args extends unknown[]>(run: (...args: Args) => Promise<void>) {
  const running = useRef(false)
  return async (...args: Args) => {
    if (running.current) return
    running.current = true
    try {
      await run(...args)
    } finally {
      running.current = false
    }
  }
}
