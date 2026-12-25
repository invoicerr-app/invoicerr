export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Closing a dialog with Escape hands focus back to the button that opened it. Leaves a screenshot
 * under `pr-screens/`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
describe("Focus after closing a dialog", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	it("returns to the Add client button", () => {
		cy.viewport(1440, 900);
		cy.visit("/clients", {
			onBeforeLoad(win) {
				win.localStorage.setItem("i18nextLng", "fr");
				win.localStorage.setItem("vite-ui-theme", "light");
			},
		});
		cy.get('[data-cy="client-add-button"]', { timeout: 20000 }).click();
		cy.get('[role="dialog"]').should("be.visible").find(":focus").should("exist");
		cy.focused().type("{esc}");
		cy.get('[role="dialog"]').should("not.exist");
		cy.focused().should("have.attr", "data-cy", "client-add-button");
		cy.screenshot("pr-screens/dialog-focus-return-fr", { capture: "viewport" });
	});
});
