/**
 * The hook of declarative reporting onto `actions/async-send.ts`'s own "sent" write: called last,
 * after the delivered artifacts are archived and the "sent" write has happened, never before either.
 *
 * ## A cousin of archiving, never a transport
 *
 * A reporting obligation makes the SELLER declare the invoice's DATA to its tax authority, whatever
 * carried the invoice to the buyer. Like archiving, it is a fact about what happens AT `sent`, keyed on
 * (seller country, document type) in the country's `reporting` section, never on the transport. This is
 * why the trigger is generic across every document type here, rather than inside a transport or a
 * type's own `deliver()`.
 *
 * ## Never silent, never throwing
 *
 * It never throws and only ever enqueues: a reporting failure must never look like the send itself
 * failed, since the invoice genuinely left. The resolution, the classification and the journaling of
 * `report:blocked` / `report:failed` (an enqueue failure included) live in `on-document-event.ts`; see
 * its header and `report-job.ts`'s for the failure vocabulary. A country with no provider obligation
 * for the event enqueues nothing: the send behaves exactly as before.
 */
import { DocumentActionQueueDispatcher } from '../queue/queue.constants';
import { defaultReportingObligationCatalogV2, ReportingObligationCatalogV2 } from './obligation-catalog';
import { reportOnDocumentEvent } from './on-document-event';

export interface ReportOnSendInput {
  companyId: string;
  typeId: string;
  documentId: string;
  queueDispatcher: DocumentActionQueueDispatcher;
}

/**
 * Called from `actions/async-send.ts`, unconditionally, for EVERY type/transport, right after the
 * archive call. NEVER throws. The resolution, classification and journaling live in
 * `on-document-event.ts` (issue #768), shared with the "validate" and "record-payment" hooks; a send
 * fires both the `sent` and the `issued` obligations.
 */
export async function reportOnSendIfObligated(
  input: ReportOnSendInput,
  catalog: ReportingObligationCatalogV2 = defaultReportingObligationCatalogV2,
): Promise<void> {
  await reportOnDocumentEvent({ event: 'sent', ...input }, catalog);
}
