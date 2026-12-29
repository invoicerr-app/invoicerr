/**
 * The machine-readable error codes the frontend branches on, each mirrored by hand from its backend
 * constant: the four projects of this repo share no package (CLAUDE.md), so this file is the one
 * place the frontend names them. Each comment points at the backend source to keep in step.
 */

/** `backend/src/modules/billing/write-gate.ts#COMPANY_BLOCKED`: the company is blocked; its message
 *  is shown as is instead of the generic one. */
export const COMPANY_BLOCKED_CODE = "COMPANY_BLOCKED"

/** `backend/src/modules/webhooks/webhooks.service.ts#validateWebhookUrl` (400): the URL is not public. */
export const WEBHOOK_URL_REFUSED_CODE = "WEBHOOK_URL_REFUSED"

/** `backend/src/modules/documents/country-policy/domestic-currency-issuance.ts#DOMESTIC_INVOICE_CURRENCY_MISMATCH_CODE`
 *  (400). #566 review: the raw catalog quote and the bare country code must never reach the toast
 *  (#554, #563), only the translated, parameterized copy. */
export const DOMESTIC_INVOICE_CURRENCY_MISMATCH_CODE = "DOMESTIC_INVOICE_CURRENCY_MISMATCH"

/** `backend/src/modules/documents/actions/client-issuance-readiness.ts#CLIENT_INCOMPLETE_CODE` (400). */
export const CLIENT_INCOMPLETE_CODE = "CLIENT_INCOMPLETE"

/** `backend/src/modules/documents/actions/invoice-identifier-readiness.ts#INVOICE_IDENTIFIERS_MISSING_CODE`
 *  (400). */
export const INVOICE_IDENTIFIERS_MISSING_CODE = "INVOICE_IDENTIFIERS_MISSING"

/** `backend/src/modules/documents/reporting/report-job.ts#DECLARATION_ANSWER_REQUIRED_CODE` (400): the
 *  payment of an imported invoice would be declared and nobody said whether it already was. */
export const DECLARATION_ANSWER_REQUIRED_CODE = "DECLARATION_ANSWER_REQUIRED"

/** `backend/src/lib/legal-signup-policy.ts#LEGAL_ACCEPTANCE_REQUIRED_CODE`: refused by the global
 *  `LegalAcceptanceGuard` (hosted-billing mode only) before `POST /account/transfers/:id/accept` runs. */
export const LEGAL_ACCEPTANCE_REQUIRED_CODE = "LEGAL_ACCEPTANCE_REQUIRED"

/** `backend/src/modules/documents/signatures/signed-version.ts#DOCUMENT_CHANGED_CODE` (#477): the 409
 *  once the document changed since the signature link was sent, on a code request or a sign attempt.
 *  Every other sign refusal keeps its plain, generic message and no code. */
export const DOCUMENT_CHANGED_CODE = "DOCUMENT_CHANGED_SINCE_REQUEST"

/** `backend/src/modules/billing/seat-gate.ts#SEAT_REQUIRED_CODE`: the 403 a member with no seat gets. */
export const SEAT_REQUIRED_CODE = "SEAT_REQUIRED"

/** `backend/src/modules/auth-extended/account-lifecycle.ts#ACCOUNT_IS_SOLE_OWNER_CODE`: account deletion
 *  refused while the user is the sole owner of a company. */
export const ACCOUNT_IS_SOLE_OWNER_CODE = "ACCOUNT_IS_SOLE_OWNER"

/** `backend/src/modules/companies/companies.service.ts#LAST_OWNER_CANNOT_LEAVE_CODE`: leaving refused
 *  for the last owner of a company. */
export const LAST_OWNER_CANNOT_LEAVE_CODE = "LAST_OWNER_CANNOT_LEAVE"

/** `backend/src/modules/documents/documents.service.ts#renderInstancePdf`'s `code`: an imported
 *  document whose original is not a PDF. */
export const IMPORT_ORIGINAL_NOT_PDF_CODE = "IMPORT_ORIGINAL_NOT_PDF"
