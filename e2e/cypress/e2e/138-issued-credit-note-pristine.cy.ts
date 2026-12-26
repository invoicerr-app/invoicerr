export {}; // makes this spec a module, not a global script -- see tsconfig.json

import { FRENCH_BUYER_IDENTIFIERS } from "../fixtures/identifiers";

const api = Cypress.env("apiUrl");

const CLIENT_NAME = "Avoir Intact SARL";

/** The client field showing its name means the invoice's values have been copied into the form. */
function expectPristine(shot: string) {
	cy.get('[data-cy="document-field-client"]', { timeout: 15000 }).should("contain.text", CLIENT_NAME);
	cy.screenshot(`pr-screens/${shot}`, { capture: "viewport", overwrite: true });
	cy.contains("Unsaved changes").should("not.exist");
}

/** Issues the invoice through the API: only the credit note's own path is under test. */
function issueInvoice(clientId: string) {
	return cy
		.request({
			method: "POST",
			url: `${api}/api/documents/types/invoice/actions/save-draft`,
			body: {
				data: {
					client: clientId,
					// Before the French e-invoicing mandate, so "send" goes over email.
					issueDate: "2026-08-30",
					dueDate: "2026-09-30",
					currency: "EUR",
					lines: [{ description: "Conseil", quantity: 1, unit: "unit", unitPrice: 100, vatRate: "20" }],
				},
			},
		})
		.then((saved) => {
			const id = saved.body.document.id as string;
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/send`,
				body: { documentId: id, data: saved.body.document.data },
			});
			cy.waitForDocumentStatus(`${api}/api/documents/${id}?typeId=invoice`, ["sent"]);
			return cy.request(`${api}/api/documents/${id}?typeId=invoice`).its("body");
		});
}

/** A linked credit note stored without a "client", as an API client (and the demo seed) creates it. */
function saveNoteWithoutClient(invoice: { id: string; data: { lines: { $rowId: string }[] } }) {
	return cy
		.request({
			method: "POST",
			url: `${api}/api/documents/types/credit-note/actions/save-draft`,
			body: {
				data: {
					invoice: invoice.id,
					correctedLines: [invoice.data.lines[0].$rowId],
					issueDate: "2026-08-31",
					currency: "EUR",
				},
			},
		})
		.its("body.document");
}

function createClientWithInvoice() {
	return cy
		.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: CLIENT_NAME,
				contactEmail: "intact@example.com",
				currency: "EUR",
				country: "France",
				countryCode: "FR",
				address: "7 Rue du Rendu",
				city: "Lyon",
				postalCode: "69002",
				isActive: true,
				type: "COMPANY",
				identifiers: FRENCH_BUYER_IDENTIFIERS,
			},
		})
		.then((client) => issueInvoice(client.body.id));
}

describe("a linked credit note opens with no unsaved change", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request({ method: "POST", url: `${api}/api/company/info`, body: { invoiceTransportId: "email" } })
			.its("status")
			.should("be.oneOf", [200, 201]);
	});

	it("after being created, saved and sent on screen", () => {
		cy.login();
		cy.viewport(1280, 900);
		createClientWithInvoice();

		cy.visit("/documents/credit-note");
		cy.get('[data-cy="document-create-button"]', { timeout: 15000 }).click();
		cy.pickDocumentClient();
		cy.pickDocumentFieldOption("invoice");
		cy.pickDate('[data-cy="document-field-issueDate-input"]', "2026-08-31");
		cy.get('[data-cy="document-action-save-draft"]').click();
		cy.get('[data-cy="document-detail-page"]', { timeout: 15000 }).should("exist");
		cy.runDocumentAction("send");
		cy.get('[data-cy="document-status-badge"]', { timeout: 30000 }).should("contain.text", "Sent");

		// Opened from its list, as a reader does.
		cy.visit("/documents/credit-note");
		cy.get('[data-cy^="document-open-link-"]', { timeout: 15000 }).first().click();
		expectPristine("1414-desktop");

		cy.viewport(360, 800);
		cy.reload();
		expectPristine("1414-phone");
	});

	it("as a draft stored without a client", () => {
		cy.login();
		cy.viewport(1280, 900);
		createClientWithInvoice().then((invoice) => {
			saveNoteWithoutClient(invoice).then((note) => {
				cy.visit(`/documents/credit-note/${note.id}`);
				expectPristine("1414-draft-without-client");
			});
		});
	});

	it("once issued from a draft stored without a client", () => {
		cy.login();
		cy.viewport(1280, 900);
		createClientWithInvoice().then((invoice) => {
			saveNoteWithoutClient(invoice).then((note) => {
				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/credit-note/actions/send`,
					body: { documentId: note.id, data: note.data },
				});
				cy.waitForDocumentStatus(`${api}/api/documents/${note.id}?typeId=credit-note`, ["sent"]);
				cy.visit(`/documents/credit-note/${note.id}`);
				expectPristine("1414-issued-without-client");
			});
		});
	});
});
