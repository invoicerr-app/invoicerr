import { z } from "zod"

import type { DocumentFieldDescriptor } from "./types"

// Built from a runtime field list, so no field type is known at compile time.
// biome-ignore lint/suspicious/noExplicitAny: the form reads each value as whatever its field holds
type FieldSchema = z.ZodType<any>

/** Applies a field's optional `min` / `max` bounds to a number or array schema. */
function withBounds<S extends { min(value: number): S; max(value: number): S }>(
  schema: S,
  field: DocumentFieldDescriptor,
): S {
  let bounded = schema
  if (field.min !== undefined) bounded = bounded.min(field.min)
  if (field.max !== undefined) bounded = bounded.max(field.max)
  return bounded
}

/**
 * Turns a descriptor's fields into a zod schema, purely for immediate in-form feedback — the
 * backend's validateAgainstDescriptor (documents/descriptors/validate.ts) is the one authority on
 * whether data is actually accepted, and every submit still goes through it. An unrecognized field
 * kind gets `z.any()` here (nothing to check client-side for it) but is still visibly unsupported in
 * the UI via DocumentField's fallback.
 */
function baseSchemaFor(field: DocumentFieldDescriptor): FieldSchema {
  switch (field.kind) {
    case "text":
    case "longText":
    case "date":
      return z.string()
    case "select": {
      const values = (field.options ?? []).map((o) => o.value)
      // `legacyOptions` (types.ts's own header) is never OFFERED as a choice, but a value already
      // persisted under it must still round-trip through this form without tripping client-side
      // validation the instant the record is reopened — e.g. a VAT-rate line saved back when
      // `options` still held bare percentages ("20") instead of today's catalog ids ("it-standard").
      const legacyValues = (field.legacyOptions ?? []).map((o) => o.value)
      // Mirrors the backend's field-kinds.ts 'select' validator exactly: an empty list always
      // accepts any non-empty string (there is nothing to check client-side, and — if
      // `allowCustomValue` isn't even set — this is also the pre-existing, unrelated "no options
      // configured" tolerance this schema already had); a NON-empty list is enforced regardless of
      // `allowCustomValue`, which only ever opens the escape hatch for an EMPTY list — `legacyOptions`
      // is a THIRD, independent way in, not gated on `allowCustomValue` either, same as the backend.
      if (field.isCurrency) return z.string().min(1)
      return values.length > 0
        ? z.string().refine((v) => values.includes(v) || legacyValues.includes(v))
        : z.string()
    }
    case "reference":
      // Multi-target (`entities`): the stored value is `{ entity, id }`, not a bare id — see
      // types.ts's `isMultiTargetReference`. Single-target (`entity`): unchanged, a bare id string.
      return field.entities?.length
        ? z.object({ entity: z.string().min(1), id: z.string().min(1) })
        : z.string()
    case "hiddenReference":
      // Always single-target, always optional (see types.ts's own `entity` doc comment) — the same
      // bare id string as single-target 'reference' above. Client-side shape only: nothing renders a
      // control for this kind (field-renderers/hidden-reference-field.tsx), so there is no form input
      // for this schema to ever reject; the backend's own 'hiddenReference' validator
      // (field-kinds.ts) is what actually enforces it on save.
      return z.string()
    case "file":
      // Mirrors the backend's own 'file' validator (field-kinds.ts) exactly — a well-shaped
      // `{ fileRef, fileName, mime }`, never the bytes themselves. Existence-on-disk is checked by
      // neither side (see that validator's own comment).
      return z.object({
        fileRef: z.string().min(1),
        fileName: z.string().min(1),
        mime: z.string().min(1),
      })
    case "number":
    case "money": {
      return withBounds(z.number(), field)
    }
    case "boolean":
      return z.boolean()
    case "array": {
      return withBounds(z.array(buildZodSchema(field.fields ?? [])), field)
    }
    case "rowSelection": {
      // Shape only, like 'array' above — whether each selected id still exists on the referenced
      // source is checked live by the renderer (row-selection-field.tsx) and, authoritatively, by
      // the backend on save (validateRowSelections); this client-side schema cannot know that.
      return withBounds(z.array(z.string()), field)
    }
    default:
      return z.any()
  }
}

/** A non-blank string, or any other non-null value. Also used by `field-renderers/primitive-fields.tsx`. */
export function isPresentValue(value: unknown): boolean {
  return typeof value === "string" ? value.trim() !== "" : value != null
}

export function buildZodSchema(fields: DocumentFieldDescriptor[]) {
  const shape: Record<string, FieldSchema> = {}
  // `requiredIfPresent` (types.ts) can't be expressed on a single field's own schema — it depends on
  // a SIBLING field's value — so it's collected here and enforced by ONE `superRefine` on the whole
  // object below, the same "one extra pass over the shape" approach every zod conditional-field
  // recipe uses. Mirrors the backend's own `validateAgainstDescriptor#isRequiredFor` exactly (same
  // predicate, same message shape) — this is client-side, in-form feedback ONLY; the backend is still
  // the one authority (this file's own header).
  const conditionallyRequired: { key: string; label: string; requiredIfPresent: string }[] = []
  // Mirror list for `requiredIfAbsent` (types.ts) — kept SEPARATE from the one above rather than one
  // shared shape with a "presence-or-absence" flag, since the two need OPPOSITE conditions in the
  // `superRefine` loop below and a single merged list would need that flag re-checked on every entry
  // anyway; two short, flat loops read more plainly than one branching one.
  const conditionallyRequiredIfAbsent: { key: string; label: string; requiredIfAbsent: string }[] = []

  for (const field of fields) {
    const schema = baseSchemaFor(field)
    shape[field.key] = field.required ? schema : schema.optional().nullable()
    if (field.requiredIfPresent) {
      conditionallyRequired.push({
        key: field.key,
        label: field.label,
        requiredIfPresent: field.requiredIfPresent,
      })
    }
    if (field.requiredIfAbsent) {
      conditionallyRequiredIfAbsent.push({
        key: field.key,
        label: field.label,
        requiredIfAbsent: field.requiredIfAbsent,
      })
    }
  }

  const base = z.object(shape)
  if (conditionallyRequired.length === 0 && conditionallyRequiredIfAbsent.length === 0) return base

  return base.superRefine((data, ctx) => {
    const record = data as Record<string, unknown>
    for (const { key, label, requiredIfPresent } of conditionallyRequired) {
      if (!isPresentValue(record[requiredIfPresent])) continue
      if (isPresentValue(record[key])) continue
      ctx.addIssue({ code: "custom", path: [key], message: `"${label}" is required.` })
    }
    for (const { key, label, requiredIfAbsent } of conditionallyRequiredIfAbsent) {
      if (isPresentValue(record[requiredIfAbsent])) continue
      if (isPresentValue(record[key])) continue
      ctx.addIssue({ code: "custom", path: [key], message: `"${label}" is required.` })
    }
  })
}

export function defaultValuesFor(fields: DocumentFieldDescriptor[]): Record<string, unknown> {
  const defaults: Record<string, unknown> = {}
  for (const field of fields) {
    if (field.kind === "array" || field.kind === "rowSelection") defaults[field.key] = []
    else if (field.kind === "boolean") defaults[field.key] = false
    else defaults[field.key] = undefined
  }
  return defaults
}

/** Names a stored currency code that is no longer offered, so a select does not render blank. */
export function withStoredCode(options: { value: string; label: string }[], value: unknown) {
  if (typeof value !== "string" || !value || options.some((option) => option.value === value)) return options
  return [...options, { value, label: value }]
}
