export {};

// Temporary: captures the pull request screenshots, removed before review.
const api = Cypress.env("apiUrl");

describe("PR screenshots: payment on a validated invoice", () => {
	let invoiceId: string;

	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request(`${api}/api/documents/references/client/search`).then(({ body }) => {
			const data = {
				client: body[0].id,
				issueDate: "2026-08-15",
				dueDate: "2026-09-15",
				currency: "EUR",
				lines: [{ description: "Consulting", quantity: 1, unit: "unit", unitPrice: 500, vatRate: "20" }],
			};
			cy.request("POST", `${api}/api/documents/types/invoice/actions/save-draft`, { data }).then((saved) => {
				invoiceId = saved.body.document.id;
				cy.request("POST", `${api}/api/documents/types/invoice/actions/validate`, { documentId: invoiceId, data });
				cy.waitForDocumentStatus(`${api}/api/documents/${invoiceId}?typeId=invoice`, ["validated"]);
			});
		});
	});

	beforeEach(() => {
		cy.viewport(1280, 720);
		cy.login();
	});

	function openActions() {
		cy.visit("/documents/invoice");
		cy.openDocument(invoiceId);
		cy.openDocumentActionsMenu();
	}

	it("after", () => {
		openActions();
		cy.get('[data-cy="document-action-record-payment"]').should("be.visible");
		cy.screenshot("pr-screens/1354-after", { capture: "viewport" });
	});

	it("before: the descriptor stubbed with dev's availableWhen", () => {
		cy.intercept("GET", /\/api\/documents\/types\/invoice(\?.*)?$/, (req) => {
			delete req.headers["if-none-match"];
			req.continue((res) => {
				for (const action of res.body.actions) {
					if (action.id === "record-payment") {
						action.availableWhen = action.availableWhen.filter((s: string) => s !== "validated");
					}
				}
			});
		});
		openActions();
		cy.get('[data-cy="document-action-record-payment"]').should("not.exist");
		cy.screenshot("pr-screens/1354-before", { capture: "viewport" });
	});
});
