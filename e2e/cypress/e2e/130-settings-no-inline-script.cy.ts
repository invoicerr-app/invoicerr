export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Issue #870: the production CSP (`nginx.conf`) is `script-src 'self'` with no `'unsafe-inline'`, so
 * any script the app puts in the page without a same-origin `src` is refused by the browser and logged
 * in the console. The e2e stack runs the Vite dev server, which sends no CSP header (and Cypress strips
 * one anyway), so a refused script would never fail a test on its own. This spec checks the page
 * itself instead, on every settings tab the signed-in user can open: no inline `<script>`, no inline
 * event handler attribute (`onclick="..."`, refused as `script-src-attr`) and no `javascript:`,
 * `vbscript:` or `data:` link.
 *
 * The one inline script the dev server adds is the React Fast Refresh preamble
 * (`import ... from "/@react-refresh"`); a production build has no such script, so it is skipped here.
 * The Cypress proxy also injects an inline script into every page it serves, which strips `integrity`
 * attributes and carries the `cypress-stripped-integrity` marker; the app never ships it, so it is
 * skipped too. Any other inline script still fails the test.
 */

// Markers of inline scripts that are not the app's: the Vite dev server preamble and the Cypress proxy
// injection. Only a script containing one of them is skipped.
const NON_APP_INLINE_SCRIPT_MARKERS = ["/@react-refresh", "cypress-stripped-integrity"];
// URL schemes that run code or load inline content when followed: never in an app link.
const SCRIPT_URL_SCHEMES = ["javascript:", "vbscript:", "data:"];

function inlineScriptProblems(doc: Document): string[] {
	const problems: string[] = [];
	for (const script of Array.from(doc.querySelectorAll("script:not([src])"))) {
		const text = script.textContent ?? "";
		if (NON_APP_INLINE_SCRIPT_MARKERS.some((marker) => text.includes(marker))) continue;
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
		const scheme = SCRIPT_URL_SCHEMES.find((prefix) => href.startsWith(prefix));
		if (!scheme) continue;
		problems.push(`${scheme} link on <${link.tagName.toLowerCase()}>`);
	}
	return problems;
}

describe("Settings pages carry no script the production CSP would refuse (#870)", () => {
	beforeEach(() => {
		// The settings sidebar this test walks is shown from the `lg` breakpoint (1024px) up; the CI
		// default viewport (1000x660) shows the mobile picker instead and hides the sidebar links.
		cy.viewport(1280, 800);
		cy.login();
	});

	it("has no inline script, inline handler or script URL link on any settings tab", () => {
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

	// The dev server sends no CSP, so `eval` succeeds here: record the calls instead. `new Function("")`
	// is the probe zod runs to find out whether it may compile schemas.
	it("never probes eval while a settings form is built", () => {
		const probes: string[] = [];
		cy.visit("/settings/company", {
			onBeforeLoad(win) {
				const host = win as unknown as { Function: FunctionConstructor };
				const record = (args: unknown[]) => {
					if (args.length === 1 && args[0] === "") probes.push(new Error().stack ?? "");
				};
				host.Function = new Proxy(host.Function, {
					apply(target, thisArg, args) {
						record(args);
						return Reflect.apply(target, thisArg, args);
					},
					construct(target, args, newTarget) {
						record(args);
						return Reflect.construct(target, args, newTarget);
					},
				});
			},
		});
		cy.get("main form", { timeout: 20000 }).should("exist");
		cy.then(() => expect(probes, "eval probes, refused by script-src 'self'").to.deep.equal([]));
	});
});
