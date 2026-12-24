export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A company in a sales tax country is asked nothing about VAT (#1395), in company settings and in
 * onboarding. Each screen leaves viewport screenshots under `pr-screens/1395-*`, uploaded by
 * `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 *
 * "Before" answers the country readiness request without `taxSystemKind`, the only fact these fields
 * are hidden on, so the screens render them as they did for every country.
 */
const api = Cypress.env("apiUrl");
const THEME_KEY = "vite-ui-theme";
const MODES = [
	{ name: "light", theme: "light", phone: false },
	{ name: "dark", theme: "dark", phone: false },
	{ name: "phone", theme: "light", phone: true },
];

function readCountry(before: boolean) {
	cy.intercept("GET", "**/api/country-readiness/US", (req) => {
		delete req.headers["if-none-match"];
		req.continue((res) => {
			if (before) delete res.body.taxSystemKind;
		});
	}).as("readiness");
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

	for (const before of [true, false]) {
		const variant = before ? "before" : "after";
		const fields = before ? "exist" : "not.exist";

		for (const mode of MODES) {
			it(`company settings, ${variant}, ${mode.name}`, () => {
				if (mode.phone) cy.viewport("iphone-x");
				readCountry(before);
				visitWithTheme("/settings/company", mode.theme);
				cy.wait("@readiness");

				cy.get('[data-cy="company-legalid-input"]', { timeout: 20000 }).scrollIntoView();
				cy.get('[data-cy="company-vat-input"]').should(fields);
				cy.screenshot(`pr-screens/1395-identifiers-${variant}-${mode.name}`, { capture: "viewport" });

				cy.get('[data-cy="company-distance-sales-regime-select"]').scrollIntoView({
					offset: { top: -300, left: 0 },
				});
				cy.get('[data-cy="company-exemptvat-switch"]').should(fields);
				cy.screenshot(`pr-screens/1395-exemption-${variant}-${mode.name}`, { capture: "viewport" });
			});

			it(`onboarding, ${variant}, ${mode.name}`, () => {
				readCountry(before);
				cy.stubCompanyLookup();
				visitWithTheme("/dashboard", mode.theme);
				cy.get('[data-cy="sidebar-company-button"]', { timeout: 15000 }).click();
				cy.get('[data-cy="sidebar-create-company-item"]').click();
				if (mode.phone) cy.viewport("iphone-x");

				cy.selectCountry("onboarding-company-country-input", "United States");
				cy.get('[data-cy="onboarding-country-next-btn"]').click();
				cy.wait("@readiness");
				cy.get('[data-cy="onboarding-legalid-input"]', { timeout: 10000 }).type("12-3456789", {
					force: true,
				});
				cy.get('[data-cy="onboarding-identifier-next-btn"]').click();

				cy.get('[data-cy="onboarding-submit-btn"]', { timeout: 20000 }).scrollIntoView();
				cy.get('[data-cy="onboarding-vat-input"]').should(fields);
				cy.screenshot(`pr-screens/1395-onboarding-${variant}-${mode.name}`, { capture: "viewport" });
			});
		}
	}
});
