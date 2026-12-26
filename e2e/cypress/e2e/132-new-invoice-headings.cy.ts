import { VARIANTS, visitVariant } from "../support/screen-variants";

/**
 * The new invoice page draws its section titles in the theme and size at hand. Leaves screenshots
 * under `pr-screens/610-*`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
describe("Section titles of the new invoice page", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	for (const variant of VARIANTS) {
		const { name } = variant;

		it(`shows the sections (${name})`, () => {
			visitVariant("/documents/invoice/new", variant);
			cy.get('[data-cy*="-step-body-"]', { timeout: 20000 }).first().should("be.visible");
			cy.screenshot(`pr-screens/610-${name}`, { capture: "fullPage" });
		});
	}
});
