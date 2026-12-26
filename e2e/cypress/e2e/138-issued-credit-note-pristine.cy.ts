export {}; // makes this spec a module, not a global script -- see tsconfig.json

import { FRENCH_BUYER_IDENTIFIERS } from "../fixtures/identifiers";

const api = Cypress.env("apiUrl");

function issue(typeId: string, data: Record<string, unknown>) {
	return cy
		.request({ method: "POST", url: `${api}/api/documents/types/${typeId}/actions/save-draft`, body: { data } })
		.then((saved) => {
			const id = saved.body.document.id as string;
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/${typeId}/actions/send`,
				body: { documentId: id, data: saved.body.document.data },
			});
			cy.waitForDocumentStatus(`${api}/api/documents/${id}?typeId=${typeId}`, ["sent"]);
			return cy.request(`${api}/api/documents/${id}?typeId=${typeId}`).its("body");
		});
}

/** Opens the record, waits for every late load to settle, and expects no pending change. */
function expectPristine(id: string, shot: string) {
	cy.visit(`/documents/credit-note/${id}`);
	cy.get('[data-cy="document-form"]', { timeout: 15000 }).should("exist");
	cy.get('[data-cy="document-field-correctedLines"]', { timeout: 15000 }).should("exist");
	cy.wait(3000);
	cy.screenshot(`pr-screens/${shot}`, { capture: "viewport", overwrite: true });
	cy.contains("Unsaved changes").should("not.exist");
}

describe("an issued credit note opens with no unsaved change", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request({ method: "POST", url: `${api}/api/company/info`, body: { invoiceTransportId: "email" } })
			.its("status")
			.should("be.oneOf", [200, 201]);
	});

	beforeEach(() => {
		cy.login();
		cy.viewport(1280, 900);
	});

	it("shows no unsaved changes bar, whether or not the empty lines table was stored", () => {
		cy.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: "Avoir Intact SARL",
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
		}).then((client) => {
			issue("invoice", {
				client: client.body.id,
				// Before the French e-invoicing mandate, so "send" goes over email.
				issueDate: "2026-08-30",
				dueDate: "2026-09-30",
				currency: "EUR",
				lines: [
					{ description: "Conseil", quantity: 1, unit: "unit", unitPrice: 100, vatRate: "20" },
					{ description: "Formation", quantity: 1, unit: "unit", unitPrice: 200, vatRate: "20" },
				],
			}).then((invoice) => {
				const note = {
					invoice: invoice.id,
					client: client.body.id,
					issueDate: "2026-08-31",
					currency: "EUR",
				};
				// The shape the create dialog stores: the free "lines" table present and empty.
				issue("credit-note", { ...note, correctedLines: [invoice.data.lines[0].$rowId], lines: [] }).then((saved) => {
					cy.log(JSON.stringify(saved.data));
					expectPristine(saved.id, "1414-issued-from-dialog");
				});
				// The shape an API client stores: no "lines" key at all.
				issue("credit-note", { ...note, correctedLines: [invoice.data.lines[1].$rowId] }).then((saved) => {
					expectPristine(saved.id, "1414-issued-without-lines");
				});
			});
		});
	});
});
