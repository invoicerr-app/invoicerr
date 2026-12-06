export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Issue #870: the production CSP (`nginx.conf`) is `script-src 'self'` with no `'unsafe-inline'`, so
 * any script the app puts in the page without a same-origin `src` is refused by the browser and logged
 * in the console. The e2e stack runs the Vite dev server, which sends no CSP header (and Cypress strips
 * one anyway), so a refused script would never fail a test on its own. This spec checks the page
 * itself instead, on every settings tab the signed-in user can open: no inline `<script>`, no inline
 * event handler attribute (`onclick="..."`, refused as `script-src-attr`) and no `javascript:` link.
 *
 * The one inline script the dev server adds is the React Fast Refresh preamble
 * (`import ... from "/@react-refresh"`); a production build has no such script, so it is skipped here.
 */

const DEV_ONLY_INLINE_SCRIPT = "/@react-refresh";

function inlineScriptProblems(doc: Document): string[] {
	const problems: string[] = [];
	for (const script of Array.from(doc.querySelectorAll("script:not([src])"))) {
		const text = script.textContent ?? "";
		if (text.includes(DEV_ONLY_INLINE_SCRIPT)) continue;
		problems.push(`inline <script>: ${text.trim().slice(0, 120)}`);
	}
	for (const element of Array.from(doc.querySelectorAll("*"))) {
		for (const attribute of Array.from(element.attributes)) {
			if (attribute.name.toLowerCase().startsWith("on")) {
				const tag = element.tagName.toLowerCase();
				problems.push(`<${tag} ${attribute.name}="${attribute.value.slice(0, 80)}">`);
			}
		}
	}
	for (const link of Array.from(doc.querySelectorAll("[href]"))) {
		const href = (link.getAttribute("href") ?? "").replace(/\s/g, "").toLowerCase();
		if (!href.startsWith("javascript:")) continue;
		problems.push(`javascript: link on <${link.tagName.toLowerCase()}>`);
	}
	return problems;
}

describe("Settings pages carry no script the production CSP would refuse (#870)", () => {
	beforeEach(() => {
		cy.login();
	});

	it("has no inline script, inline handler or javascript: link on any settings tab", () => {
		cy.visit("/settings/company");
		cy.get('a[href^="/settings/"]', { timeout: 20000 }).should("have.length.greaterThan", 3);
		cy.get('a[href^="/settings/"]').then(($links) => {
			const hrefs = $links.toArray().map((link) => link.getAttribute("href") ?? "");
			const paths = Array.from(new Set(hrefs));
			// One full load of the first tab (the document an operator opens), then in-app navigation
			// through the rest: what the browser would refuse can come from either, and twenty full
			// reloads of the dev server would eat most of this test's time limit.
			for (const path of paths) {
				cy.get(`a[href="${path}"]`).first().scrollIntoView().click();
				cy.location("pathname").should("eq", path);
				cy.get("main", { timeout: 20000 }).should("exist");
				cy.document().then((doc) => {
					expect(inlineScriptProblems(doc), `CSP-refused content on ${path}`).to.deep.equal([]);
				});
			}
		});
	});
});
