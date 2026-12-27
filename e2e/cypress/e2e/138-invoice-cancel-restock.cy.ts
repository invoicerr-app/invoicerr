export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Cancelling an invoice that took stock asks whether to put the items back. Leaves viewport
 * screenshots under `pr-screens/1388-*`, the one without the box being the dialog as it was.
 */
const api = Cypress.env("apiUrl");

function createClient() {
	return cy
		.request("POST", `${api}/api/clients`, {
			name: "Restock Client SARL",
			contactEmail: "restock@example.com",
			currency: "EUR",
			country: "FR",
			address: "1 Rue du Stock",
			city: "Paris",
			postalCode: "75001",
			isActive: true,
			type: "COMPANY",
			identifiers: [{ scheme: "LEGAL_ID", value: "123456789" }],
		})
		.its("body.id");
}

/** An invoice of 4 units, sent; with `articleId` it takes them from stock. */
function sendInvoice(client: string, articleId?: string) {
	const data = {
		client,
		issueDate: "2026-08-30",
		dueDate: "2026-09-30",
		currency: "EUR",
		lines: [
			{ articleId, description: "Widget", quantity: 4, unit: "unit", unitPrice: 100, vatRate: "20" },
		],
	};
	return cy
		.request("POST", `${api}/api/documents/types/invoice/actions/save-draft`, { data })
		.its("body.document.id")
		.then((documentId: string) => {
			cy.request("POST", `${api}/api/documents/types/invoice/actions/send`, { documentId, data });
			cy.waitForDocumentStatus(`${api}/api/documents/${documentId}?typeId=invoice`, ["sent"]);
			return cy.wrap(documentId);
		});
}

function openCancelConfirmation(invoiceId: string) {
	cy.visit(`/documents/invoice/${invoiceId}`);
	cy.get(`[data-cy="document-correction-button-${invoiceId}"]`, { timeout: 15000 }).click();
	cy.get('[data-cy="document-correction-route-CANCEL_AND_REPLACE-button"]').click();
	cy.get('[data-cy="document-correction-confirm-cancel"]').should("be.visible");
}

function screenshot(name: string) {
	for (const [device, width, height] of [
		["desktop", 1440, 900],
		["phone", 390, 844],
	] as const) {
		cy.viewport(width, height);
		cy.get('[data-cy="document-correction-confirm-cancel"]').should("be.visible");
		cy.screenshot(`pr-screens/1388-${name}-${device}`, { capture: "viewport", overwrite: true });
	}
	cy.viewport(1440, 900);
}

function confirmCancel() {
	cy.intercept("POST", "**/api/documents/types/invoice/actions/cancel").as("cancel");
	cy.get('[data-cy="document-correction-confirm-cancel-confirm"]').click();
	cy.wait("@cancel").its("response.body.document.status").should("eq", "cancelled");
}

describe("Cancelling an invoice asks whether to restock", () => {
	let clientId: string;
	let articleId: string;

	const stockShouldBe = (quantity: number) =>
		cy.request(`${api}/api/articles/${articleId}`).its("body.quantity").should("eq", quantity);

	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request("POST", `${api}/api/company/info`, { invoiceTransportId: "email" });
		createClient().then((id: string) => {
			clientId = id;
		});
		cy.request("POST", `${api}/api/articles`, {
			name: "Widget",
			unitPrice: 100,
			vatRate: 20,
			quantity: 10,
		}).then((res) => {
			articleId = res.body.id;
		});
	});

	beforeEach(() => cy.login());

	it("leaves the stock alone when the box is unticked", () => {
		sendInvoice(clientId, articleId).then((invoiceId: string) => {
			stockShouldBe(6);
			openCancelConfirmation(invoiceId);
			cy.get('[data-cy="document-correction-confirm-cancel-restock"]').should(
				"have.attr",
				"aria-checked",
				"true",
			);
			screenshot("cancel-took-stock");
			cy.get('[data-cy="document-correction-confirm-cancel-restock"]').click();
			confirmCancel();
			stockShouldBe(6);
		});
	});

	it("puts the items back when the box stays ticked", () => {
		sendInvoice(clientId, articleId).then((invoiceId: string) => {
			stockShouldBe(2);
			openCancelConfirmation(invoiceId);
			confirmCancel();
			stockShouldBe(6);
		});
	});

	it("shows no box for an invoice that took no stock", () => {
		sendInvoice(clientId).then((invoiceId: string) => {
			openCancelConfirmation(invoiceId);
			cy.get('[data-cy="document-correction-confirm-cancel-restock"]').should("not.exist");
			screenshot("cancel-no-stock");
		});
	});
});
