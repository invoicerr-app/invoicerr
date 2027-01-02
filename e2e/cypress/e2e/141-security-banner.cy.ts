export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * The security banner. The e2e backend is not a release build and has no advisory, so the real API
 * only shows the silent side; the rendering side stubs this app's own endpoint, the same departure
 * `82-version-check.cy.ts` takes. Who is allowed an answer is proven against a real database in
 * `backend/src/modules/version/security-alert.controller.spec.ts`.
 */
const api = Cypress.env("apiUrl");
const ENDPOINT = `${api}/api/instance/security-alert`;

function stubAlert(severity: string, advisoryIds: string[]) {
	cy.intercept("GET", ENDPOINT, {
		body: {
			alert: {
				severity,
				advisoryIds,
				advisoryUrl: "https://github.com/invoicerr-app/invoicerr/security/advisories",
				fixedVersion: "26.12.0-beta.6",
			},
		},
	}).as("securityAlert");
}

describe("Security banner", () => {
	it("(1) refuses an anonymous caller", () => {
		cy.clearCookies();
		cy.request({ url: ENDPOINT, failOnStatusCode: false }).its("status").should("eq", 401);
	});

	it("(2) shows nothing when the API has nothing to say", () => {
		cy.login();
		cy.request(ENDPOINT).its("body").should("deep.equal", { alert: null });
		cy.intercept("GET", ENDPOINT).as("securityAlert");
		cy.visit("/dashboard");
		cy.wait("@securityAlert");
		cy.get('[data-cy="security-banner"]').should("not.exist");
	});

	it("(3) keeps a high severity alert on screen, with its fix and links", () => {
		cy.login();
		stubAlert("high", ["GHSA-high"]);
		cy.visit("/dashboard");
		cy.get('[data-cy="security-banner"]', { timeout: 15000 })
			.should("be.visible")
			.and("contain.text", "26.12.0-beta.6");
		cy.get('[data-cy="security-banner-advisory"]').should("have.attr", "target", "_blank");
		cy.get('[data-cy="security-banner-update-guide"]')
			.should("have.attr", "href")
			.and("include", "/user-guide/security-updates");
		cy.get('[data-cy="security-banner-dismiss"]').should("not.exist");
	});

	it("(4) dismisses a medium alert until a new advisory appears", () => {
		cy.login();
		stubAlert("medium", ["GHSA-one"]);
		cy.visit("/dashboard");
		cy.get('[data-cy="security-banner-dismiss"]', { timeout: 15000 }).click();
		cy.get('[data-cy="security-banner"]').should("not.exist");

		cy.reload();
		cy.wait("@securityAlert");
		cy.get('[data-cy="sidebar-app-version"]', { timeout: 15000 }).should("be.visible");
		cy.get('[data-cy="security-banner"]').should("not.exist");

		stubAlert("medium", ["GHSA-one", "GHSA-two"]);
		cy.reload();
		cy.get('[data-cy="security-banner"]', { timeout: 15000 }).should("be.visible");
	});
});
