/** The screens a pull request shows side by side: both themes on desktop, then a phone. */
const VARIANTS = [
	{ name: "light", theme: "light", width: 1280, height: 800 },
	{ name: "dark", theme: "dark", width: 1280, height: 800 },
	{ name: "mobile", theme: "light", width: 390, height: 844 },
];

/** A suite that opens `path` signed in, once per variant, and hands each one to `check`. */
export function describeScreenVariants(
	suite: string,
	path: string,
	behaviour: string,
	check: (variant: (typeof VARIANTS)[number]) => void,
): void {
	describe(suite, () => {
		before(() => {
			cy.resetAndSeed();
		});

		beforeEach(() => {
			cy.login();
		});

		for (const variant of VARIANTS) {
			it(`${behaviour} (${variant.name})`, () => {
				cy.viewport(variant.width, variant.height);
				cy.visit(path, {
					onBeforeLoad(win) {
						win.localStorage.setItem("vite-ui-theme", variant.theme);
					},
				});
				check(variant);
			});
		}
	});
}
