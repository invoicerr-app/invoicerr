export {};

const api = Cypress.env("apiUrl");

function prScreenshot(name: string) {
	// Clicking "Actions" scrolls the header, and its status badge, out of the captured viewport.
	cy.get('[data-cy="document-detail-page"]').scrollIntoView();
	cy.get('[data-cy="document-detail-page"] [data-cy="document-status-badge"]').should("be.visible");
	cy.screenshot(`pr-screens/${name}`, { capture: "viewport", overwrite: true });
}

function runAction(typeId: string, actionId: string, body: object) {
	return cy
		.request("POST", `${api}/api/documents/types/${typeId}/actions/${actionId}`, body)
		.its("body.document.id");
}

describe("Goods receipt cancellation", () => {
	before(() => cy.resetAndSeed());

	beforeEach(() => cy.login());

	it("cancels a recorded goods receipt from its detail page", () => {
		cy.request<{ id: string }[]>(`${api}/api/documents/references/client/search`).then(({ body }) => {
			runAction("purchase-order", "save-draft", {
				data: {
					supplier: body[0].id,
					issueDate: "2026-08-30",
					currency: "EUR",
					lines: [{ description: "Office chairs", quantity: 10, unitPrice: 25 }],
				},
			}).then((purchaseOrder) => {
				const data = {
					purchaseOrder,
					receiptDate: "2026-09-02",
					lines: [{ description: "Office chairs", quantityReceived: 10 }],
				};
				runAction("goods-receipt", "save-draft", { data }).then((documentId) => {
					// "record" validates the data it is sent, exactly as the form posts it.
					runAction("goods-receipt", "record", { documentId, data });
					cy.visit(`/documents/goods-receipt/${documentId}`);
				});
			});
		});

		cy.get('[data-cy="document-detail-page"] [data-cy="document-status-badge"]', { timeout: 15000 }).should(
			"contain.text",
			"Recorded",
		);
		cy.openDocumentActionsMenu();
		cy.get('[data-cy="document-action-cancel-receipt"]').should("be.visible");
		prScreenshot("1378-goods-receipt-recorded-cancel-action");

		cy.get('[data-cy="document-action-cancel-receipt"]').click();
		cy.get('[data-cy="document-detail-page"] [data-cy="document-status-badge"]', { timeout: 15000 }).should(
			"contain.text",
			"Cancelled",
		);
		prScreenshot("1378-goods-receipt-cancelled");
	});
});
