export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Only the currencies ISO 4217 has in force can be chosen, and a company still storing a withdrawn one
 * is asked to pick another. Leaves viewport screenshots under `pr-screens/currencies-*`.
 */
const api = Cypress.env("apiUrl");
const THEME_KEY = "vite-ui-theme";
const MODES = [
	{ name: "light", theme: "light", phone: false },
	{ name: "dark", theme: "dark", phone: false },
	{ name: "phone", theme: "light", phone: true },
];

function openCompanySettings(theme: string) {
	cy.visit("/settings/company", {
		onBeforeLoad(win) {
			win.localStorage.setItem(THEME_KEY, theme);
		},
	});
	cy.get('[data-cy="company-currency-select"]', { timeout: 20000 }).scrollIntoView();
}

describe("Only currencies in force", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.task("setCompanyStoredCurrency", { email: "john.doe@acme.org", currency: "HRK" });
	});

	beforeEach(() => {
		cy.login();
	});

	for (const mode of MODES) {
		it(`asks for another currency, ${mode.name}`, () => {
			if (mode.phone) cy.viewport("iphone-x");
			openCompanySettings(mode.theme);

			cy.get('[data-cy="currency-select-retired"]').should("contain", "HRK");
			// Offset so the select stays in the frame above its warning.
			cy.get('[data-cy="company-currency-select"]').scrollIntoView({ offset: { top: -200, left: 0 } });
			cy.screenshot(`pr-screens/currencies-retired-${mode.name}`, { capture: "viewport" });
		});
	}

	it("links the warning to the field it is about", () => {
		openCompanySettings("light");

		cy.get('[data-cy="currency-select-retired"]')
			.invoke("attr", "id")
			.then((id) => {
				cy.get('[data-cy="company-currency-select"] button')
					.first()
					.invoke("attr", "aria-describedby")
					.should("contain", id);
			});
	});

	it("does not offer a withdrawn currency", () => {
		openCompanySettings("light");
		cy.openSearchSelect("company-currency-select");
		cy.get('[data-cy="company-currency-select"] input').type("kuna");

		cy.get('[data-cy="company-currency-select-options"]').should("not.contain", "Croatian");
		cy.screenshot("pr-screens/currencies-search-kuna", { capture: "viewport" });
	});

	it("takes a withdrawn currency on an exchange rate, not a code ISO never had", () => {
		openCompanySettings("light");
		cy.openSearchSelect("currency-rate-to-select");
		cy.get('[data-cy="currency-rate-to-select"] input').type("bitcoin");
		cy.get('[data-cy="currency-rate-to-select-options"]').should("not.contain", "Bitcoin");
		cy.get('[data-cy="currency-rate-to-select"] input').clear().type("kuna");
		cy.get('[data-cy="currency-rate-to-select-options"]').should(
			"contain",
			"Croatian Kuna (HRK, withdrawn)",
		);
		cy.screenshot("pr-screens/currencies-rate-withdrawn", { capture: "viewport" });

		cy.request({
			method: "POST",
			url: `${api}/api/company/currency-rates`,
			body: { from: "EUR", to: "HRK", rate: 7.5345 },
		})
			.its("status")
			.should("be.oneOf", [200, 201]);
		cy.request({
			method: "POST",
			url: `${api}/api/company/currency-rates`,
			body: { from: "EUR", to: "BTC", rate: 1 },
			failOnStatusCode: false,
		})
			.its("status")
			.should("eq", 400);
	});

	it("refuses a new document in the stored currency", () => {
		cy.request({
			method: "POST",
			url: `${api}/api/documents/types/invoice/actions/save-draft`,
			body: {
				data: {
					issueDate: "2026-01-01",
					dueDate: "2026-01-31",
					currency: "HRK",
					lines: [{ description: "Widget", quantity: 1, unitPrice: 10, vatRate: "20" }],
				},
			},
			failOnStatusCode: false,
		}).then((response) => {
			expect(response.status).to.eq(400);
			expect(JSON.stringify(response.body)).to.contain("is not a currency in force");
		});
	});

	it("still saves the company with its stored currency, and refuses another retired one", () => {
		const url = `${api}/api/company/info`;
		cy.request({ method: "POST", url, body: { currency: "HRK" } })
			.its("status")
			.should("be.oneOf", [200, 201]);
		cy.request({ method: "POST", url, body: { currency: "BTC" }, failOnStatusCode: false })
			.its("status")
			.should("eq", 400);
	});
});
