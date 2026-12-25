export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * The invoices chart names its months in the interface language. Leaves a screenshot under
 * `pr-screens/`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
describe("Month names of the invoices chart", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	it("shows the months in French", () => {
		const currentMonth = new Intl.DateTimeFormat("fr", {
			month: "short",
			year: "2-digit",
			timeZone: "UTC",
		}).format(new Date());

		cy.viewport(1440, 900);
		cy.visit("/dashboard", {
			onBeforeLoad(win) {
				win.localStorage.setItem("i18nextLng", "fr");
				win.localStorage.setItem("vite-ui-theme", "light");
			},
		});
		cy.get('[data-cy="widget-invoice:issued-per-month"]', { timeout: 20000 })
			.scrollIntoView()
			.should("contain.text", currentMonth);
		cy.screenshot("pr-screens/dashboard-month-names-fr", { capture: "viewport" });
	});
});
