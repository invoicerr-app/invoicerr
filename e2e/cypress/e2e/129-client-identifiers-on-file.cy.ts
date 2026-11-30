export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A client keeps an identifier its current country no longer asks for (#1091): the edit form lists
 * it under "Other identifiers on file" instead of dropping it. The client is created through the API
 * in France, with its LEGAL_ID plus an SDI code France never asks for (left over from a previous
 * Italian address), then opened for edit.
 *
 * `countryCode` is sent alongside the human `country` name, as `resetAndSeed` does: the form asks for
 * the country's identifier requirements by ISO code only, and without them it cannot tell which
 * identifiers are "other", so the section would never render.
 *
 * Each theme, and the phone viewport, leaves a viewport screenshot under `pr-screens/1091-*`,
 * uploaded by `cypress.yml` as the `pr-screenshots-shard-*` artifact so the pull request can show
 * the real screen.
 */
const api = Cypress.env("apiUrl");
const CLIENT_EMAIL = "identifiers-on-file@example.com";
const THEME_KEY = "vite-ui-theme";

function createClient() {
	return cy.request({
		method: "POST",
		url: `${api}/api/clients`,
		body: {
			name: "Kept Identifiers SAS",
			contactEmail: CLIENT_EMAIL,
			currency: "EUR",
			country: "France",
			countryCode: "FR",
			address: "1 Rue de la Paix",
			city: "Paris",
			postalCode: "75002",
			isActive: true,
			type: "COMPANY",
			identifiers: [
				{ scheme: "LEGAL_ID", value: "123456789" },
				{ scheme: "IT_SDI", value: "ABC1234" },
			],
		},
	});
}

function openOnFileSection(theme: "light" | "dark") {
	cy.visit("/clients", {
		onBeforeLoad(win) {
			win.localStorage.setItem(THEME_KEY, theme);
		},
	});
	cy.get('[data-cy="clients-search"]', { timeout: 10000 }).type(CLIENT_EMAIL);
	cy.get(`[data-cy="edit-client-button-${CLIENT_EMAIL}"]`, { timeout: 10000 }).click();
	cy.get('[data-cy="client-dialog"]', { timeout: 5000 }).should("be.visible");
	cy.get('[data-cy="client-identifiers-on-file"]', { timeout: 10000 })
		.scrollIntoView()
		.should("be.visible")
		.and("contain.text", "IT_SDI")
		.and("contain.text", "ABC1234");
	cy.get('[data-cy="client-identifier-remove-IT_SDI"]')
		.should("be.visible")
		.and("have.attr", "aria-label", "Remove IT_SDI");
}

describe("Client identifiers on file", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		createClient();
	});

	beforeEach(() => {
		cy.login();
	});

	it("shows a kept identifier in the light theme", () => {
		openOnFileSection("light");
		cy.get("html").should("not.have.class", "dark");
		cy.screenshot("pr-screens/1091-identifiers-on-file-light", { capture: "viewport" });
	});

	it("shows a kept identifier in the dark theme", () => {
		openOnFileSection("dark");
		cy.get("html").should("have.class", "dark");
		cy.screenshot("pr-screens/1091-identifiers-on-file-dark", { capture: "viewport" });
	});

	it("shows a kept identifier on a phone", () => {
		cy.viewport("iphone-x");
		openOnFileSection("light");
		cy.screenshot("pr-screens/1091-identifiers-on-file-phone", { capture: "viewport" });
	});
});
