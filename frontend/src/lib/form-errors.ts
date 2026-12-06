import type { ErrorOption } from "react-hook-form"

/** The part of a Zod issue this needs; a `ZodError`'s `issues` fit as they are. */
export interface FieldIssue {
  readonly path: readonly PropertyKey[]
  readonly message: string
}

/**
 * Puts each issue of a failed `safeParse` back onto its top-level field as a manual error, so
 * `FormMessage` renders it. Issues not rooted at a named field (a root refinement) are skipped.
 * Returns the first field that got an error, for the caller to bring into view.
 */
export function applyZodIssues(
  form: { setError: (name: never, error: ErrorOption) => void },
  issues: readonly FieldIssue[],
): string | undefined {
  let firstErrorField: string | undefined
  for (const issue of issues) {
    const key = issue.path[0]
    if (typeof key !== "string") continue
    form.setError(key as never, { type: "manual", message: issue.message })
    firstErrorField ??= key
  }
  return firstErrorField
}
