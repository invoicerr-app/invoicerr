import { PRE_MANDATE_DATE } from "../support/credit-notes";
import { FRENCH_BUYER_IDENTIFIERS } from "../fixtures/identifiers";

/**
 * Dashboard tile titles follow the UI language, per-currency tiles included (#1304). Leaves a viewport
 * screenshot under `pr-screens/1304-*`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*`
 * artifact. One sent invoice gives the dashboard its per-currency tiles.
 */
const api = Cypress.env("apiUrl");
const ACTIONS = `${api}/api/documents/types/invoice/actions`;

describe("Dashboard tile titles in French", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		// Email delivery, for an invoice issued before France's e-invoicing mandate: otherwise send answers 501.
		cy.request("POST", `${api}/api/company/info`, { invoiceTransportId: "email" });
		cy.request("POST", `${api}/api/clients`, {
			name: "Client Français",
			contactEmail: "facturation@example.com",
			address: "1 Rue Quelconque",
			postalCode: "75002",
			city: "Paris",
			country: "France",
			currency: "EUR",
			isActive: true,
			identifiers: FRENCH_BUYER_IDENTIFIERS,
		}).then(({ body: client }) => {
			const dueDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
			const line = { description: "Conseil", quantity: 1, unit: "day", unitPrice: 1000, vatRate: "20" };
			const data = { client: client.id, issueDate: PRE_MANDATE_DATE, dueDate, currency: "EUR", lines: [line] };
			cy.request("POST", `${ACTIONS}/save-draft`, { data }).then(({ body }) => {
				const documentId = body.document.id;
				cy.request("POST", `${ACTIONS}/send`, { documentId, data });
				cy.waitForDocumentStatus(`${api}/api/documents/${documentId}?typeId=invoice`, ["sent"]);
			});
		});
	});

	it("shows the dashboard with French tile titles", () => {
		cy.login();
		// The size of the CI browser window: anything larger is cut off in the screenshot.
		cy.viewport(1280, 720);
		cy.visit("/dashboard", {
			onBeforeLoad(win) {
				win.localStorage.setItem("vite-ui-theme", "light");
				win.localStorage.setItem("i18nextLng", "fr");
			},
		});
		cy.get('[data-cy="dashboard-widgets"][aria-busy="false"]', { timeout: 20000 }).should("exist");
		// The tiles sit below the fold, inside a scrolling panel: centre a translated one in the frame.
		cy.contains('[data-slot="card-title"]', "Factures en attente", { timeout: 15000 })
			.then(($title) => $title[0].scrollIntoView({ block: "center" }))
			.should("be.visible");
		cy.screenshot("pr-screens/1304-dashboard-fr", { capture: "viewport" });
	});
});
