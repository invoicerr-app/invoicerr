export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Settings > Company no longer offers the "Date Format" setting that was never saved (#1393). Leaves a
 * viewport screenshot of the "Other Settings" section under `pr-screens/1393-*`, uploaded by
 * `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
describe("Company settings without a date format field", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	it("shows the other settings without it", () => {
		cy.viewport(1280, 720);
		cy.visit("/settings/company", {
			onBeforeLoad(win) {
				win.localStorage.setItem("vite-ui-theme", "light");
			},
		});
		cy.get('[data-cy="company-name-input"]', { timeout: 30000 }).should("not.have.value", "");
		cy.get('[data-cy="company-pdfformat-select"]').should("exist");
		cy.get('[data-cy="company-dateformat-select"]').should("not.exist");
		cy.get('[data-cy="company-iban-input"]').scrollIntoView({ offset: { top: -200, left: 0 } });
		cy.get('[data-cy="company-pdfformat-select"]').should("be.visible");
		cy.screenshot("pr-screens/1393-company-settings-after", { capture: "viewport" });
	});
});
