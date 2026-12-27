/** The screens a pull request shows side by side: both themes on desktop, then a phone. */
export const VARIANTS = [
	{ name: "light", theme: "light", width: 1280, height: 800 },
	{ name: "dark", theme: "dark", width: 1280, height: 800 },
	{ name: "mobile", theme: "light", width: 390, height: 844 },
];

/** Opens `path` at the size and in the theme of one variant. */
export function visitVariant(path: string, variant: (typeof VARIANTS)[number]): void {
	cy.viewport(variant.width, variant.height);
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem("vite-ui-theme", variant.theme);
		},
	});
}
