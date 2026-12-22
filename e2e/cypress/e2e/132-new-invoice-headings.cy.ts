export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * The new invoice page draws its section titles in the theme and size at hand. Leaves screenshots
 * under `pr-screens/610-*`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
const SHOTS = [
	{ name: "light", theme: "light", width: 1280, height: 800 },
	{ name: "dark", theme: "dark", width: 1280, height: 800 },
	{ name: "mobile", theme: "light", width: 390, height: 844 },
];

describe("Section titles of the new invoice page", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	for (const { name, theme, width, height } of SHOTS) {
		it(`shows the sections (${name})`, () => {
			cy.viewport(width, height);
			cy.visit("/documents/invoice/new", {
				onBeforeLoad(win) {
					win.localStorage.setItem("vite-ui-theme", theme);
				},
			});
			cy.get('[data-cy*="-step-body-"]', { timeout: 20000 }).first().should("be.visible");
			cy.screenshot(`pr-screens/610-${name}`, { capture: "fullPage" });
		});
	}
});
