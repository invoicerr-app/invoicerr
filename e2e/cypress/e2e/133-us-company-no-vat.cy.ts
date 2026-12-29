export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A company in a sales tax country is asked nothing about VAT (#1395), in company settings and in
 * onboarding. Each screen leaves viewport screenshots under `pr-screens/1395-*`, uploaded by
 * `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
const api = Cypress.env("apiUrl");
const THEME_KEY = "vite-ui-theme";
const MODES = [
	{ name: "light", theme: "light", phone: false },
	{ name: "dark", theme: "dark", phone: false },
	{ name: "phone", theme: "light", phone: true },
];

function watchReadiness() {
	cy.intercept("GET", "**/api/country-readiness/US").as("readiness");
}

function visitWithTheme(path: string, theme: string) {
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem(THEME_KEY, theme);
		},
	});
}

describe("A United States company is asked nothing about VAT", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request({
			method: "POST",
			url: `${api}/api/company/info`,
			body: {
				name: "Acme Software Inc",
				country: "United States",
				countryCode: "US",
				companyLaw: null,
				currency: "USD",
				invoiceTransportId: "email",
				identifiers: [{ scheme: "LEGAL_ID", value: "12-3456789" }],
			},
		});
	});

	beforeEach(() => {
		cy.login();
	});

	for (const mode of MODES) {
		it(`company settings, ${mode.name}`, () => {
			if (mode.phone) cy.viewport("iphone-x");
			watchReadiness();
			visitWithTheme("/settings/company", mode.theme);
			cy.wait("@readiness");

			cy.get('[data-cy="company-legalid-input"]', { timeout: 20000 }).scrollIntoView();
			cy.get('[data-cy="company-vat-input"]').should("not.exist");
			cy.screenshot(`pr-screens/1395-identifiers-${mode.name}`, { capture: "viewport" });

			cy.get('[data-cy="company-distance-sales-regime-select"]').scrollIntoView({
				offset: { top: -300, left: 0 },
			});
			cy.get('[data-cy="company-exemptvat-switch"]').should("not.exist");
			cy.screenshot(`pr-screens/1395-exemption-${mode.name}`, { capture: "viewport" });
		});

		it(`onboarding, ${mode.name}`, () => {
			watchReadiness();
			cy.stubCompanyLookup();
			visitWithTheme("/dashboard", mode.theme);
			cy.get('[data-cy="sidebar-company-button"]', { timeout: 15000 }).click();
			cy.get('[data-cy="sidebar-create-company-item"]').click();
			if (mode.phone) cy.viewport("iphone-x");

			cy.selectCountry("onboarding-company-country-input", "United States");
			cy.get('[data-cy="onboarding-country-next-btn"]').click();
			cy.wait("@readiness");
			cy.get('[data-cy="onboarding-legalid-input"]', { timeout: 10000 })
				.should("be.visible")
				.and("be.enabled")
				.type("12-3456789");
			cy.get('[data-cy="onboarding-identifier-next-btn"]').click();

			cy.get('[data-cy="onboarding-submit-btn"]', { timeout: 20000 }).scrollIntoView();
			cy.get('[data-cy="onboarding-vat-input"]').should("not.exist");
			cy.screenshot(`pr-screens/1395-onboarding-${mode.name}`, { capture: "viewport" });
		});
	}
});
