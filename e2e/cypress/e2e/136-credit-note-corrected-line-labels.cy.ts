export {}; // makes this spec a module, not a global script -- see tsconfig.json

import { FRENCH_BUYER_IDENTIFIERS } from "../fixtures/identifiers";
import { uiMoney } from "../support/money";

const api = Cypress.env("apiUrl");

// The row sits low in the form, and CI's window is 720 px high: a taller viewport would be cut off.
function capture(name: string, width: number) {
	cy.viewport(width, 700);
	cy.get('[data-cy="document-field-correctedLines"] label')
		.last()
		.scrollIntoView({ offset: { top: -300, left: 0 } });
	cy.screenshot(`pr-screens/${name}`, { capture: "viewport", overwrite: true });
}

describe("a credit note's corrected lines read like lines", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request({ method: "POST", url: `${api}/api/company/info`, body: { invoiceTransportId: "email" } })
			.its("status")
			.should("be.oneOf", [200, 201]);
	});

	it("labels the quantity, unit price and VAT rate of each invoice line", () => {
		cy.login();
		cy.viewport(1280, 900);
		cy.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: "Lignes Lisibles SARL",
				contactEmail: "lignes@example.com",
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
				issueDate: "2026-08-30",
				dueDate: "2026-09-30",
				currency: "EUR",
				lines: [{ description: "R3 Consulting", quantity: 3, unit: "hour", unitPrice: 33.33, vatRate: "20" }],
			};
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/save-draft`,
				body: { data: invoice },
			}).then((saved) => {
				// A draft invoice cannot be corrected.
				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/invoice/actions/send`,
					body: { documentId: saved.body.document.id, data: saved.body.document.data },
				});
				cy.waitForDocumentStatus(`${api}/api/documents/${saved.body.document.id}?typeId=invoice`, ["sent"]);
				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/credit-note/actions/save-draft`,
					body: {
						data: {
							invoice: saved.body.document.id,
							client: client.body.id,
							correctedLines: [saved.body.document.data.lines[0].$rowId],
							issueDate: "2026-08-31",
							currency: "EUR",
						},
					},
				}).then((note) => {
					cy.visit(`/documents/credit-note/${note.body.document.id}`);
					cy.get('[data-cy="document-field-correctedLines"]', { timeout: 15000 })
						.should("contain.text", "R3 Consulting");
					cy.get('[data-cy="document-field-correctedLines"] label')
						.last()
						.invoke("text")
						.should("match", /^R3 Consulting/)
						.and("match", /Quantity\s*3/)
						.and("include", uiMoney(33.33))
						.and("match", /VAT rate\s*20/);
					capture("1419-corrected-lines", 1280);
					capture("1419-corrected-lines-phone", 360);
					cy.window().then((win) => win.localStorage.setItem("vite-ui-theme", "dark"));
					cy.reload();
					cy.get('[data-cy="document-field-correctedLines"]', { timeout: 15000 })
						.should("contain.text", "R3 Consulting");
					capture("1419-corrected-lines-dark", 1280);
				});
			});
		});
	});
});
