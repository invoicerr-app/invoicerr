export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * The skip link is the first Tab stop and is really drawn once focused, which jsdom cannot tell
 * since it has no stylesheet. Leaves screenshots under `pr-screens/1308-*`, uploaded by
 * `cypress.yml` as the `pr-screenshots-shard-*` artifact.
 */
const SHOTS = [
	{ name: "light", theme: "light", width: 1280, height: 800 },
	{ name: "dark", theme: "dark", width: 1280, height: 800 },
	{ name: "mobile", theme: "light", width: 390, height: 844 },
];
const LINK = '[data-cy="skip-to-content"]';

describe("Skip to content link", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	for (const { name, theme, width, height } of SHOTS) {
		it(`shows on the first Tab press and moves focus to the content (${name})`, () => {
			cy.viewport(width, height);
			cy.visit("/dashboard", {
				onBeforeLoad(win) {
					win.localStorage.setItem("vite-ui-theme", theme);
				},
			});
			cy.get('[data-cy^="widget-"]', { timeout: 20000 }).should("exist");
			cy.get("html").should("have.class", theme);

			cy.press(Cypress.Keyboard.Keys.TAB);
			cy.get(LINK)
				.should("have.focus")
				.and("be.visible")
				.and(($link) => {
					const link = $link[0];
					const doc = link.ownerDocument;
					const view = doc.documentElement;
					const box = link.getBoundingClientRect();
					// Visually hidden, the link is a 1px box.
					expect(box.width, "width").to.be.greaterThan(60);
					expect(box.height, "height").to.be.greaterThan(24);
					expect(box.left, "left edge").to.be.at.least(0);
					expect(box.top, "top edge").to.be.at.least(0);
					expect(box.right, "right edge").to.be.at.most(view.clientWidth);
					expect(box.bottom, "bottom edge").to.be.at.most(view.clientHeight);
					const onTop = doc.elementFromPoint(
						box.left + box.width / 2,
						box.top + box.height / 2,
					);
					expect(link.contains(onTop), "nothing covers the link").to.equal(true);
				});
			cy.screenshot(`pr-screens/1308-${name}`, { capture: "viewport" });

			cy.press(Cypress.Keyboard.Keys.ENTER);
			cy.get("#main-content").should("have.focus");
			cy.location("hash").should("eq", "");
		});
	}
});
