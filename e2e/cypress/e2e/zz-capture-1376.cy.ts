export {};

// Temporary: captures the pull request screenshots, removed before review.
const api = Cypress.env("apiUrl");

describe("PR screenshots: send refused outside demo mode", () => {
	before(() => {
		cy.resetAndSeed();
	});

	it("before: what dev also answers in a demo", () => {
		cy.viewport(1280, 720);
		cy.login();
		cy.request("POST", `${api}/api/company/info`, { invoiceTransportId: "email" });
		cy.request(`${api}/api/documents/references/client/search`).then(({ body }) => {
			const data = {
				client: body[0].id,
				issueDate: new Date().toISOString().slice(0, 10),
				dueDate: "2027-01-31",
				currency: "EUR",
				lines: [{ description: "Consulting", quantity: 1, unit: "unit", unitPrice: 500, vatRate: "20" }],
			};
			cy.request("POST", `${api}/api/documents/types/invoice/actions/save-draft`, { data }).then((saved) => {
				const id = saved.body.document.id;
				cy.visit("/documents/invoice");
				cy.runDocumentRowAction(id, "send");
				cy.get("[data-sonner-toast]", { timeout: 15000 }).should("be.visible");
				cy.wait(500);
				cy.screenshot("pr-screens/1376-before", { capture: "viewport" });
			});
		});
	});
});
