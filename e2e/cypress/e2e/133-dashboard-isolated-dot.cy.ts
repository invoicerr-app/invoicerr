export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A month with no neighbour has no segment to draw: the chart has to mark it with a dot. The overview
 * response is narrowed to a single expected month, which the real clock cannot be relied on to produce.
 */
describe("Dashboard chart with a single expected month", () => {
	before(() => {
		cy.resetAndSeed();
	});

	it("marks the lone point", () => {
		cy.login();
		cy.intercept({ method: "GET", pathname: "/api/documents/dashboard/overview" }, (req) => {
			delete req.headers["if-none-match"];
			req.continue((res) => {
				const last = res.body.months.length - 1;
				res.body.months = res.body.months.map((month: { month: string }, index: number) => ({
					...month,
					collected: null,
					expected: index === last ? 1200 : null,
				}));
			});
		}).as("overview");

		cy.viewport(1280, 800);
		cy.visit("/dashboard");
		cy.wait("@overview");
		cy.get('[data-cy="dashboard-overview-chart"] [data-isolated-dot="expected"]', { timeout: 20000 }).should(
			"have.length",
			1,
		);
		cy.get('[data-cy="dashboard-overview-chart"]').scrollIntoView();
		cy.screenshot("pr-screens/1284-single-expected-month", { capture: "viewport", overwrite: true });
	});
});
