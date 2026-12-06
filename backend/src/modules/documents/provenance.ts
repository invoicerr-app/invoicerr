/**
 * The provenance every sourced catalogue in this module shares: its two shapes and its validity rule.
 * They live here, beside the catalogues rather than inside one of them, so that a catalogue gating its
 * own facts does not have to depend on another catalogue's schema just to reuse them.
 *
 * Each catalogue names its own union of these two shapes (`PolicyProvenance`, `VatRateProvenance`,
 * `IdentifierProvenance`, `TaxSystemProvenance`...) and keeps its own gate, error class and messages,
 * built from a `ProvenanceMessages` table. `tax/tax-unions` declares its own shapes: its `legal`
 * branch carries an extra `source`.
 */

export interface LegalProvenance {
  kind: 'legal';
  /** The exact text this fact is based on, quoted, not paraphrased. */
  sourceText: string;
  /** ISO date (yyyy-mm-dd) this text was last checked against its source. */
  sourceCheckedAt: string;
}

export interface UnverifiedProvenance {
  kind: 'unverified';
  /** What would have to be checked (which text, which register, which authority) to turn this into a
   *  `legal` entry. Never left blank. */
  resolutionNote: string;
}

/** The two shapes every catalogue's provenance takes, whatever name it gives their union. */
export type SourcedProvenance = LegalProvenance | UnverifiedProvenance;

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
