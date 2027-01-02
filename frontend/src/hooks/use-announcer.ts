import * as React from "react"

/** Messages for screen reader live regions, each emptied 100 ms after it is set. */
export function useAnnouncer() {
  const [politeMessage, setPoliteMessage] = React.useState("")
  const [assertiveMessage, setAssertiveMessage] = React.useState("")

  const announce = React.useCallback((message: string, priority: "polite" | "assertive" = "polite") => {
    if (priority === "assertive") {
      setAssertiveMessage(message)
    } else {
      setPoliteMessage(message)
    }
  }, [])

  // Cleared from effects so that unmounting cancels the pending timer.
  React.useEffect(() => {
    if (!politeMessage) return
    const timer = setTimeout(() => setPoliteMessage(""), 100)
    return () => clearTimeout(timer)
  }, [politeMessage])

  React.useEffect(() => {
    if (!assertiveMessage) return
    const timer = setTimeout(() => setAssertiveMessage(""), 100)
    return () => clearTimeout(timer)
  }, [assertiveMessage])

  return { politeMessage, assertiveMessage, announce }
}
