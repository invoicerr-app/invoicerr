/**
 * An amount exactly as the app shows it on screen: `formatMajor` in `frontend/src/lib/money.ts`
 * formats it for the interface language, which the app takes from this same browser's language
 * (`€1,234.50` in English). Only for screen text: PDFs and emails are rendered by the backend.
 */
export function uiMoney(major: number, currency = "EUR", decimals = 2): string {
	return new Intl.NumberFormat(navigator.language, {
		style: "currency",
		currency,
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals,
	}).format(major);
}
