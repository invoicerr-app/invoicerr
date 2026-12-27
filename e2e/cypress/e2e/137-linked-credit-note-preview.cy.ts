export {}; // makes this spec a module, not a global script -- see tsconfig.json

import { FRENCH_BUYER_IDENTIFIERS } from "../fixtures/identifiers";
import { uiMoney } from "../support/money";

const api = Cypress.env("apiUrl");

describe("the create preview of a linked credit note shows the corrected lines and their total", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request({ method: "POST", url: `${api}/api/company/info`, body: { invoiceTransportId: "email" } })
			.its("status")
			.should("be.oneOf", [200, 201]);
	});

	it("prices the ticked invoice lines before the draft is saved", () => {
		cy.login();
		cy.viewport(1280, 900);
		cy.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: "Apercu Avoir SARL",
				contactEmail: "apercu@example.com",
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
		}).then((client) => {
			const invoice = {
				client: client.body.id,
				// Before the French e-invoicing mandate, so "send" goes over email.
				issueDate: "2026-08-30",
				dueDate: "2026-09-30",
				currency: "EUR",
				lines: [
					{
						description: "Formation annulee",
						quantity: 2,
						unit: "day",
						unitPrice: 300,
						vatRate: "20",
						discountPercent: 10,
					},
				],
			};
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/save-draft`,
				body: { data: invoice },
			}).then((saved) => {
				const id = saved.body.document.id as string;
				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/invoice/actions/send`,
					body: { documentId: id, data: saved.body.document.data },
				});
				cy.waitForDocumentStatus(`${api}/api/documents/${id}?typeId=invoice`, ["sent"]);

				cy.visit("/documents/credit-note");
				cy.get('[data-cy="document-create-button"]', { timeout: 15000 }).click();
				cy.get('[data-cy="document-create-dialog"]', { timeout: 10000 }).should("be.visible");
				cy.pickDocumentFieldOption("invoice");
				cy.pickToday('[data-cy="document-field-issueDate-input"]');
				cy.get('[data-cy="document-create-recap-line-count"]').should("contain.text", "1");
				cy.get('[data-cy="document-create-dialog"] [data-cy="document-paper"]')
					.should("contain.text", "Formation annulee")
					.and("contain.text", uiMoney(540));
				cy.get('[data-cy="document-create-dialog"] [data-cy="document-paper-gross"]').should(
					"contain.text",
					uiMoney(648),
				);
				cy.screenshot("pr-screens/1420-create-preview", { capture: "viewport", overwrite: true });

				// On a phone the total sits in the footer. Captured before the assertion, so a
				// failing run shows the screen too.
				cy.viewport(360, 700);
				cy.get('[data-cy="document-create-dialog"]').should("be.visible");
				cy.wait(500);
				cy.screenshot("pr-screens/1420-footer-phone", { capture: "viewport", overwrite: true });
				cy.get('[data-cy="document-create-footer-total"]').should("contain.text", uiMoney(648));
			});
		});
	});
});
