/**
 * A calendar date keeps its own day in a browser west of UTC (#1380). The browser time zone is
 * overridden through the DevTools protocol, so the runner itself stays in UTC. Leaves a viewport
 * screenshot under `pr-screens/1380-*`, uploaded by `cypress.yml` as the `pr-screenshots-shard-*`
 * artifact.
 */
export {}; // makes this spec a module, not a global script

const api = Cypress.env("apiUrl");

function emulateTimeZone(timezoneId: string) {
	return cy.wrap(null, { log: false }).then(() =>
		Cypress.automation("remote:debugger:protocol", {
			command: "Emulation.setTimezoneOverride",
			params: { timezoneId },
		}),
	);
}

describe("Invoice dates in America/Los_Angeles", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request("POST", `${api}/api/clients`, {
			name: "West Coast Client",
			contactEmail: "billing@example.com",
			address: "1 Rue Quelconque",
			postalCode: "75002",
			city: "Paris",
			country: "France",
			currency: "EUR",
			isActive: true,
		}).then(({ body: client }) => {
			const line = { description: "Consulting", quantity: 1, unit: "day", unitPrice: 1000, vatRate: "20" };
			const data = {
				client: client.id,
				issueDate: "2026-08-31",
				dueDate: "2026-09-30",
				currency: "EUR",
				lines: [line],
			};
			cy.request("POST", `${api}/api/documents/types/invoice/actions/save-draft`, { data });
		});
	});

	// The override lives in the browser, not in the test: clear it for the specs that follow.
	after(() => {
		emulateTimeZone("");
	});

	it("shows the issue date on its own day in the invoice list", () => {
		cy.login();
		emulateTimeZone("America/Los_Angeles");
		cy.viewport(1440, 900);
		cy.visit("/documents/invoice", {
			onBeforeLoad(win) {
				win.localStorage.setItem("vite-ui-theme", "light");
				win.localStorage.setItem("i18nextLng", "en");
			},
		});
		// Without this the screenshot would prove nothing: a UTC browser never had the bug.
		cy.window().should((win) => {
			expect(new win.Date("2026-08-31T00:00:00Z").getDate(), "browser is west of UTC").to.equal(30);
		});
		cy.contains("8/31/2026", { timeout: 20000 }).should("be.visible");
		cy.contains("8/30/2026").should("not.exist");
		cy.screenshot("pr-screens/1380-invoice-list-los-angeles", { capture: "viewport" });
	});
});
