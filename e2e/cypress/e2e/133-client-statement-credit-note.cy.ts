import { FRENCH_BUYER_IDENTIFIERS } from "../fixtures/identifiers";
import { uiMoney } from "../support/money";

/**
 * Issue #1273: on the client statement a credit note reads as a deduction and names itself, never as
 * a settled invoice. Also takes the pull request screenshot of that screen.
 */
const api = Cypress.env("apiUrl");
const CLIENT_EMAIL = "statement-credit-note@example.com";
// Before France's 2026-09-01 mandate, which refuses delivery by email from that date on.
const ISSUE_DATE = "2026-08-31";

function sendNewDocument(typeId: string, data: Record<string, unknown>) {
	return cy
		.request({ method: "POST", url: `${api}/api/documents/types/${typeId}/actions/save-draft`, body: { data } })
		.then((saved) => {
			const id = saved.body?.document?.id as string;
			const draft = saved.body?.document?.data as { lines: { $rowId: string }[] };
			expect(id, `${typeId} draft created`).to.be.a("string");
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/${typeId}/actions/send`,
				body: { documentId: id, data: draft },
			})
				.its("status")
				.should("be.oneOf", [200, 201]);
			cy.waitForDocumentStatus(`${api}/api/documents/${id}?typeId=${typeId}`, ["sent"]);
			return cy.wrap({ id, data: draft });
		});
}

describe("Client account statement with a credit note", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request({ method: "POST", url: `${api}/api/company/info`, body: { invoiceTransportId: "email" } })
			.its("status")
			.should("be.oneOf", [200, 201]);
	});

	beforeEach(() => {
		cy.login();
	});

	it("shows the credit note as a negative amount, named as such", () => {
		cy.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: "Statement Credit SARL",
				contactEmail: CLIENT_EMAIL,
				currency: "EUR",
				country: "FR",
				address: "1 Rue de l'Avoir",
				city: "Paris",
				postalCode: "75001",
				isActive: true,
				type: "COMPANY",
				identifiers: FRENCH_BUYER_IDENTIFIERS,
			},
		}).then((client) => {
			sendNewDocument("invoice", {
				client: client.body.id,
				issueDate: ISSUE_DATE,
				dueDate: "2026-09-30",
				currency: "EUR",
				lines: [
					{ description: "Refunded", quantity: 1, unit: "hour", unitPrice: 120, vatRate: "20" },
					{ description: "Kept", quantity: 1, unit: "hour", unitPrice: 80, vatRate: "20" },
				],
			}).then((invoice) => {
				sendNewDocument("credit-note", {
					invoice: invoice.id,
					correctedLines: [invoice.data.lines[0].$rowId],
					issueDate: ISSUE_DATE,
					currency: "EUR",
					reason: "Line refunded.",
				}).then((creditNote) => {
					cy.viewport(1440, 900);
					cy.intercept({ method: "GET", pathname: "/api/clients" }).as("clientsList");
					cy.visit("/clients");
					cy.wait("@clientsList", { timeout: 20000 });
					cy.get(`[data-cy="client-row-menu-${CLIENT_EMAIL}"]`, { timeout: 15000 }).click();
					cy.get(`[data-cy="statement-client-button-${CLIENT_EMAIL}"]`, { timeout: 15000 }).click();
					// The type column names the credit note; the last column, its payment status, stays empty.
					cy.get(`[data-cy="client-statement-row-${creditNote.id}"]`, { timeout: 15000 })
						.should("contain.text", "Credit note")
						.and("contain.text", uiMoney(-144))
						.find("td")
						.last()
						.should("be.empty");
					cy.get(`[data-cy="client-statement-row-${invoice.id}"]`).should("exist");

					// The amounts use a web font: a screenshot taken before it loads shows blank cells.
					cy.document().its("fonts.status").should("eq", "loaded");
					cy.get(`[data-cy="client-statement-row-${creditNote.id}"]`).scrollIntoView();
					cy.get('[data-cy="client-statement-total"]').should("be.visible");
					cy.screenshot("pr-screens/1273-client-statement-after", { capture: "viewport" });
				});
			});
		});
	});
});
