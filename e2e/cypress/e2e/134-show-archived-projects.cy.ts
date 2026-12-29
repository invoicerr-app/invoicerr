export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * An archived project can still be shown after a reload, through "Show archived projects" (#1270).
 * Leaves viewport screenshots under `pr-screens/1270-*`, uploaded by `cypress.yml` as the
 * `pr-screenshots-shard-*` artifact.
 */
const api = Cypress.env("apiUrl");
const MODES = [
	{ name: "light", theme: "light", phone: false },
	{ name: "dark", theme: "dark", phone: false },
	{ name: "phone", theme: "light", phone: true },
];

function createProject(clientId: string, name: string) {
	return cy.request({
		method: "POST",
		url: `${api}/api/projects`,
		body: { clientId, name, hourlyRate: 100 },
	});
}

describe("Time tracking: archived projects after a reload", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request(`${api}/api/clients/search?query=`).then(({ body }) => {
			const clientId = body.find((client: { name: string }) => client.name === "Test Client").id;
			createProject(clientId, "Website redesign");
			createProject(clientId, "Legacy intranet").then(({ body: project }) => {
				cy.request("PATCH", `${api}/api/projects/${project.id}`, { isArchived: true });
			});
		});
	});

	beforeEach(() => {
		cy.login();
	});

	for (const mode of MODES) {
		it(`shows the archived project once the switch is on, ${mode.name}`, () => {
			if (mode.phone) cy.viewport("iphone-x");
			cy.visit("/time-tracking", {
				onBeforeLoad(win) {
					win.localStorage.setItem("vite-ui-theme", mode.theme);
				},
			});
			cy.contains("button", "Website redesign", { timeout: 15000 }).should("be.visible");
			cy.reload();
			cy.contains("button", "Website redesign", { timeout: 15000 }).should("be.visible");
			cy.contains("button", "Legacy intranet").should("not.exist");

			cy.get("#show-archived-projects").click();
			cy.contains("button", "Legacy intranet").should("be.visible").and("contain.text", "Archived");
			cy.contains("button", "Legacy intranet").scrollIntoView();
			cy.screenshot(`pr-screens/1270-show-archived-after-reload-${mode.name}`, { capture: "viewport" });
		});
	}
});
