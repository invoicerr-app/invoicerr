export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Issue #1275: the line net is rounded once, on the product, so 1000 x 0.004 is 4.00 and not 0.00.
 * Leaves a screenshot under `pr-screens/1275-*`, uploaded by `cypress.yml` as the
 * `pr-screenshots-shard-*` artifact.
 */
const api = Cypress.env("apiUrl");

describe("A unit price below one cent (issue #1275)", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		// CI's headless Firefox window is 1280x720: a larger viewport is captured cut off.
		cy.viewport(1280, 720);
		cy.login();
	});

	it("totals the line on the product and prints the price with all its decimals", () => {
		cy.request(`${api}/api/clients`).then((clients) => {
			const list = clients.body.clients ?? clients.body;
			const issueDate = new Date().toISOString().slice(0, 10);
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/save-draft`,
				body: {
					data: {
						client: list[0].id,
						issueDate,
						dueDate: issueDate,
						currency: "EUR",
						lines: [{ description: "Tiny unit price", quantity: 1000, unitPrice: 0.004, vatRate: "20" }],
					},
				},
			}).then((draft) => {
				const id = draft.body?.document?.id as string;
				expect(id, "invoice draft created").to.be.a("string");
				cy.visit(`/documents/invoice/${id}`);
				// 4.00 net + 20% VAT.
				cy.get('[data-cy="document-detail-amount"]', { timeout: 20000 }).should("contain.text", "4.80");
				// Scoped to the preview beside the form: the first "0.004" in the page is the phone-only line
				// summary, hidden at this width.
				cy.get('[data-cy="document-detail-live-paper"]').contains("0.004").should("be.visible");
				cy.get('[data-cy="document-paper-gross"]').should("contain.text", "4.80");
				// Keeps the header amount and the whole preview, line and totals, in one frame.
				cy.get('[data-cy="document-detail-amount"]').scrollIntoView({ offset: { top: -30, left: 0 } });
				// The figures use a web font: without it they are blank in the capture.
				cy.document().its("fonts.status").should("eq", "loaded");
				cy.screenshot("pr-screens/1275-after", { capture: "viewport" });
			});
		});
	});
});
