import type { DocumentInstance } from "@/components/documents/types"

/**
 * Issue #340 - mirrors the backend's own `document-import.types.ts#hasTransmissionEvidence`
 * verbatim: any of the four transmission facts an import can declare (SdI id, KSeF number, PA
 * reference - all three stored in `data.importTransmissionEvidence`, the same non-declared-field
 * convention `received-invoice.descriptor.ts`'s own `fileRef` already uses - or the ATCUD, stored on
 * its own real column). Only ever meaningful for a "imported" document; the caller checks that
 * separately.
 */
export function hasImportTransmissionEvidence(instance: DocumentInstance): boolean {
  const evidence = (instance.data?.importTransmissionEvidence ?? {}) as Record<string, unknown>
  return Boolean(
    (typeof evidence.sdiId === "string" && evidence.sdiId.trim()) ||
      (typeof evidence.ksefNumber === "string" && evidence.ksefNumber.trim()) ||
      (typeof evidence.paReference === "string" && evidence.paReference.trim()) ||
      instance.atcud,
  )
}
