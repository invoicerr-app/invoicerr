export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A received invoice headlines the gross its supplier stated, in the list and on its own page, even
 * when the lines add up to something else. Leaves screenshots under `pr-screens/1258-*`.
 */
const api = Cypress.env("apiUrl");

describe("Headline amount of a received invoice", () => {
	let invoiceId: string;

	before(() => {
		cy.resetAndSeed();
		cy.login();
		// The line adds up to 600.00 while the supplier states 650.00.
		cy.request({
			method: "POST",
			url: `${api}/api/documents/types/received-invoice/actions/receive`,
			body: {
				data: {
					supplier: "Fixture Supplier SARL",
					supplierNumber: "HEADLINE-0001",
					issueDate: "2026-08-20",
					currency: "EUR",
					netAmount: 500,
					vatAmount: 100,
					grossAmount: 650,
					lines: [{ description: "Supplier services", quantity: 5, unitPrice: 100, vatRate: "20" }],
				},
			},
		}).then(({ body }) => {
			invoiceId = body.document.id;
		});
	});

	beforeEach(() => {
		cy.login();
		cy.viewport(1280, 800);
	});

	it("shows the stated gross in the list", () => {
		cy.visit("/documents/received-invoice");
		cy.get(`[data-cy="document-row-amount-${invoiceId}"]`, { timeout: 20000 }).should("contain.text", "650");
		cy.screenshot("pr-screens/1258-list", { capture: "viewport" });
	});

	it("shows the stated gross in the detail header", () => {
		cy.visit(`/documents/received-invoice/${invoiceId}`);
		cy.get('[data-cy="document-detail-amount"]', { timeout: 20000 }).should("contain.text", "650");
		cy.screenshot("pr-screens/1258-detail", { capture: "viewport" });
	});
});
