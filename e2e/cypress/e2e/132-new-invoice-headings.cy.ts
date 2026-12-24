import { describeScreenVariants } from "../support/screen-variants";

/**
 * The new invoice page draws its section titles in the theme and size at hand. Leaves screenshots
 * under `pr-screens/610-*`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
describeScreenVariants(
	"Section titles of the new invoice page",
	"/documents/invoice/new",
	"shows the sections",
	({ name }) => {
		cy.get('[data-cy*="-step-body-"]', { timeout: 20000 }).first().should("be.visible");
		cy.screenshot(`pr-screens/610-${name}`, { capture: "fullPage" });
	},
);
