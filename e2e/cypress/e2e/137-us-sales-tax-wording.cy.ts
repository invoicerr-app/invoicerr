export {}; // makes this spec a module, not a global script

/**
 * A company in a sales tax country reads "sales tax", never "VAT", on the dashboard and in the article
 * dialog (#1294). Leaves viewport screenshots under `pr-screens/1294-*`, uploaded by `cypress.yml` as
 * the `pr-screenshots-shard-*` artifact.
 */
const api = Cypress.env("apiUrl");

function visitInEnglish(path: string) {
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem("vite-ui-theme", "light");
			win.localStorage.setItem("i18nextLng", "en");
		},
	});
}

describe("Sales tax wording for a US company", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request("POST", `${api}/api/company/info`, {
			name: "Acme Software Inc",
			country: "United States",
			countryCode: "US",
			companyLaw: null,
			currency: "USD",
			identifiers: [{ scheme: "LEGAL_ID", value: "12-3456789" }],
		});
	});

	beforeEach(() => {
		cy.login();
		cy.viewport(1440, 900);
	});

	it("names the sales tax on the dashboard", () => {
		visitInEnglish("/dashboard");
		cy.get('[data-cy="dashboard-widgets"][aria-busy="false"]', { timeout: 20000 }).should("exist");
		cy.contains('[data-cy="dashboard-overview-invoiced"]', "excl. sales tax", { timeout: 15000 })
			.scrollIntoView({ offset: { top: -20, left: 0 } })
			.should("be.visible");
		cy.screenshot("pr-screens/1294-dashboard-us", { capture: "viewport" });
	});

	it("names the sales tax in the Add Article dialog", () => {
		visitInEnglish("/articles");
		cy.contains("button", "Add Article", { timeout: 20000 }).click();
		cy.contains('[role="dialog"]', "Price & sales tax").should("be.visible");
		cy.screenshot("pr-screens/1294-add-article-us", { capture: "viewport" });
	});
});
