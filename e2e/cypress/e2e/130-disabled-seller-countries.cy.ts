export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * The company country picker leaves out the seller countries this instance disables. The backend
 * refusal itself is covered by the backend specs; this spec checks the screen and leaves viewport
 * screenshots under `pr-screens/1129-*`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*`
 * artifact.
 *
 * "Before" is the setting unset, which is the behaviour the instance had before the setting existed.
 * "After" answers the seller-countries endpoint with Portugal disabled: the e2e backend is shared by
 * every spec of the shard, so the setting cannot be turned on for this spec alone.
 */
const COUNTRY = "company-country-input";
const THEME_KEY = "vite-ui-theme";

function openCountryPicker(theme: "light" | "dark", disabled: string[] | null) {
	if (disabled) {
		cy.intercept("GET", "**/api/country-readiness/seller-countries", {
			statusCode: 200,
			body: { disabledCountryCodes: disabled },
		}).as("sellerCountries");
	} else {
		cy.intercept("GET", "**/api/country-readiness/seller-countries").as("sellerCountries");
	}
	cy.visit("/settings/company", {
		onBeforeLoad(win) {
			win.localStorage.setItem(THEME_KEY, theme);
		},
	});
	cy.wait("@sellerCountries");
	cy.get(`[data-cy="${COUNTRY}"] button`, { timeout: 20000 }).first().click({ force: true });
	cy.get(`[data-cy="${COUNTRY}-options"]`, { timeout: 5000 }).should("exist");
	cy.get(`[data-cy="${COUNTRY}"] input`).clear({ force: true }).type("Portu", { force: true });
}

describe("Disabled seller countries in the company country picker", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	it("offers Portugal when no seller country is disabled", () => {
		openCountryPicker("light", null);
		cy.get(`[data-cy="${COUNTRY}-option-portugal"]`).should("exist");
		cy.screenshot("pr-screens/1129-before-light", { capture: "viewport" });
	});

	for (const theme of ["light", "dark"] as const) {
		it(`leaves Portugal out when it is disabled (${theme})`, () => {
			openCountryPicker(theme, ["PT"]);
			cy.get(`[data-cy="${COUNTRY}-option-portugal"]`).should("not.exist");
			cy.screenshot(`pr-screens/1129-after-${theme}`, { capture: "viewport" });
			cy.get(`[data-cy="${COUNTRY}"] input`).clear({ force: true }).type("Fran", { force: true });
			cy.get(`[data-cy="${COUNTRY}-option-france"]`).should("exist");
		});
	}

	it("offers Portugal in the dark theme when nothing is disabled", () => {
		openCountryPicker("dark", null);
		cy.get(`[data-cy="${COUNTRY}-option-portugal"]`).should("exist");
		cy.screenshot("pr-screens/1129-before-dark", { capture: "viewport" });
	});
});
