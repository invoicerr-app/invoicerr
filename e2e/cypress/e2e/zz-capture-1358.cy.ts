export {};

// Temporary: captures the pull request screenshots, removed before review.
const api = Cypress.env("apiUrl");

describe("PR screenshots: deposit on an accepted quote", () => {
	let quoteId: string;

	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request(`${api}/api/documents/references/client/search`).then(({ body }) => {
			const data = {
				client: body[0].id,
				issueDate: new Date().toISOString().slice(0, 10),
				currency: "EUR",
				lines: [{ description: "Website redesign", quantity: 1, unitPrice: 2000, vatRate: "20" }],
			};
			cy.request("POST", `${api}/api/documents/types/quote/actions/save-draft`, { data }).then((saved) => {
				quoteId = saved.body.document.id;
				const url = `${api}/api/documents/${quoteId}?typeId=quote`;
				cy.request("POST", `${api}/api/documents/types/quote/actions/send`, {
					documentId: quoteId,
					data,
					params: { recipient: "test.client@example.com" },
				});
				cy.waitForDocumentStatus(url, ["sent"]);
				cy.request(url).then(({ body: sent }) => {
					cy.request("POST", `${api}/api/documents/types/quote/actions/accept-manually`, {
						documentId: quoteId,
						data: sent.data,
						params: { note: "Accepted by phone" },
					});
				});
				cy.waitForDocumentStatus(url, ["signed", "accepted"]);
			});
		});
	});

	beforeEach(() => {
		cy.viewport(1280, 720);
		cy.login();
	});

	function openActions() {
		cy.visit("/documents/quote");
		cy.openDocument(quoteId);
		cy.openDocumentActionsMenu();
	}

	it("before: the descriptor stubbed with dev's availableWhen", () => {
		cy.intercept("GET", /\/api\/documents\/types\/quote(\?.*)?$/, (req) => {
			delete req.headers["if-none-match"];
			req.continue((res) => {
				for (const action of res.body.actions) {
					if (["request-deposit", "request-installments"].includes(action.id)) {
						action.availableWhen = ["sent"];
					}
				}
			});
		});
		openActions();
		cy.get('[data-cy="document-action-request-deposit"]').should("not.exist");
		cy.screenshot("pr-screens/1358-before", { capture: "viewport" });
	});

	it("after", () => {
		openActions();
		cy.get('[data-cy="document-action-request-deposit"]').should("be.visible");
		cy.screenshot("pr-screens/1358-after", { capture: "viewport" });
	});
});
