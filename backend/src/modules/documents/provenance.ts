/**
 * The provenance validity rule every sourced catalogue in this module shares. It lives here, beside
 * the catalogues rather than inside one of them, so that a catalogue gating its own facts does not
 * have to depend on another catalogue's schema just to reuse it.
 *
 * Each catalogue still declares its own provenance type (`PolicyProvenance`, `VatRateProvenance`,
 * `IdentifierProvenance`, `TaxSystemProvenance`...): they are all structurally the two shapes of
 * `SourcedProvenance` below, so any of them can be checked here. Each gate keeps its own error class
 * and its own messages, built from a `ProvenanceMessages` table.
 */

/** The two shapes every catalogue's provenance takes, whatever name it declares them under. */
export type SourcedProvenance =
  | { kind: 'legal'; sourceText: string; sourceCheckedAt: string }
  | { kind: 'unverified'; resolutionNote: string };

/** What is wrong with a provenance, or `null` when it is valid: `legal` needs a citation and the date
 *  it was checked, `unverified` needs a resolution note, nothing else is valid. The ONE validity rule
 *  every catalogue's provenance gate applies (`country-policy`, `operators`, `reporting`, `vat-rates`,
 *  `country-identifiers`, `domestic-reverse-charge` and `tax/tax-systems`); each gate keeps its own
 *  error class and its own messages. */
export type ProvenanceProblem = 'no-kind' | 'legal-incomplete' | 'unverified-no-note';

export function provenanceProblem(
  provenance: SourcedProvenance | null | undefined,
): ProvenanceProblem | null {
  const candidate = provenance as { kind?: unknown } | null | undefined;
  if (!candidate || (candidate.kind !== 'legal' && candidate.kind !== 'unverified')) return 'no-kind';
  if (candidate.kind === 'legal') {
    const legal = provenance as Extract<SourcedProvenance, { kind: 'legal' }>;
    if (!legal.sourceText?.trim() || !legal.sourceCheckedAt?.trim()) return 'legal-incomplete';
    return null;
  }
  const unverified = provenance as Extract<SourcedProvenance, { kind: 'unverified' }>;
  if (!unverified.resolutionNote?.trim()) return 'unverified-no-note';
  return null;
}

/** One message per `ProvenanceProblem`, built from the gate's own two labels. */
export type ProvenanceMessages = Record<ProvenanceProblem, (context: string, label: string) => string>;
