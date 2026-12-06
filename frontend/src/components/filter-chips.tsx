import type * as React from "react"

import { cn } from "@/lib/utils"

/**
 * The list header's filter chips, shared by the document list (components/documents/
 * document-list.tsx) and the plain-data screens (pages/(app)/_shared/data-list.tsx, which
 * re-exports them). They live under `components/` so the document list never reaches into `pages/`.
 */

interface FilterChipProps {
  label: string
  count?: number
  active: boolean
  onClick: () => void
  dataCy?: string
  /** A state (not a category) shows a coloured dot before its label: `success` for the live one,
   *  `muted` for the dormant one. A category (a role, a type) carries no dot at all; colour
   *  means "state" here and nowhere else, which is what the old three-coloured chips lost. */
  tone?: "success" | "muted" | "warning"
}

const DOT_CLASSES: Record<NonNullable<FilterChipProps["tone"]>, string> = {
  success: "bg-success-foreground",
  muted: "bg-muted-foreground",
  warning: "bg-warning-foreground",
}

/** One filter as a segment of a segmented control: a real `<button aria-pressed>`, never a `Badge`
 *  with an onClick. Active = lifted onto the card, so the header keeps a single blue control. */
export function FilterChip({ label, count, active, onClick, dataCy, tone }: FilterChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "focus-ring inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium outline-none transition-colors duration-150",
        active
          ? "bg-card text-foreground shadow-[0_1px_2px_oklch(0.2_0.03_230/15%)] dark:bg-raised"
          : "text-ink-2 hover:text-foreground",
      )}
      data-cy={dataCy}
    >
      {tone && <span aria-hidden="true" className={cn("size-1.5 rounded-full", DOT_CLASSES[tone])} />}
      <span>{label}</span>
      {count !== undefined && <span className="tabular-nums text-xs text-muted-foreground">{count}</span>}
    </button>
  )
}

interface FilterChipGroupProps {
  label: string
  dataCy?: string
  children: React.ReactNode
}

/** A single scrolling segmented control rather than a wrapping cloud of pills. */
export function FilterChipGroup({ label, dataCy, children }: FilterChipGroupProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-lg bg-muted p-[3px] [scrollbar-width:none]"
      data-cy={dataCy}
    >
      {children}
    </div>
  )
}
