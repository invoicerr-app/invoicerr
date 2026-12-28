export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Imported documents stay out of the accounting export unless asked for (#1422). Leaves captures
 * under `pr-screens/1422-*`; "before" is the same screen with the new box removed from the DOM.
 */
const api = Cypress.env("apiUrl");
const CHECKBOX = '[data-cy="accounting-export-include-imported"]';
const BOUNDARY = "e2e-original";

function importInvoice(client: string) {
	cy.request({
		method: "POST",
		url: `${api}/api/documents/attachments/upload`,
		headers: { "content-type": `multipart/form-data; boundary=${BOUNDARY}` },
		body: [
			`--${BOUNDARY}`,
			'Content-Disposition: form-data; name="file"; filename="old.pdf"',
			"Content-Type: application/pdf",
			"",
			"%PDF-1.4 %%EOF",
			`--${BOUNDARY}--`,
			"",
		].join("\r\n"),
	}).then((uploaded) => {
		const originalFile = typeof uploaded.body === "string" ? JSON.parse(uploaded.body) : uploaded.body;
		cy.request("POST", `${api}/api/documents/types/invoice/import`, {
			originalNumber: "OLD-1422",
			originalFile,
			transmissionEvidence: {},
			data: {
				client,
				issueDate: "2024-03-15",
				dueDate: "2024-04-15",
				currency: "EUR",
				lines: [{ description: "Consulting", quantity: 1, unit: "day", unitPrice: 100, vatRate: "20" }],
			},
		});
	});
}

const exportedRows = (query: string) =>
	cy
		.request(`${api}/api/accounting-export?from=2024-03-01&to=2024-03-31${query}`)
		.then((res) => (res.body as string).split("\n").slice(1));

describe("Accounting export of imported documents", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	it("lists an imported invoice only when asked to", () => {
		cy.request("POST", `${api}/api/clients`, {
			name: "Imported Client SARL",
			contactEmail: "imported-client@example.com",
			currency: "EUR",
			country: "FR",
			address: "1 Rue de l'Export",
			city: "Paris",
			postalCode: "75001",
			isActive: true,
			type: "COMPANY",
			identifiers: [{ scheme: "LEGAL_ID", value: "123456789" }],
		}).then((client) => importInvoice(client.body.id));

		exportedRows("").should("deep.equal", []);
		exportedRows("&includeImported=true").should((rows) => {
			expect(rows).to.have.length(1);
			expect(rows[0]).to.include("invoice,OLD-1422,2024-03-15");
		});
	});

	for (const theme of ["light", "dark"]) {
		it(`offers an unticked box on screen, ${theme}`, () => {
			cy.visit("/settings/accountingExport", {
				onBeforeLoad(win) {
					win.localStorage.setItem("vite-ui-theme", theme);
				},
			});
			cy.get(CHECKBOX, { timeout: 15000 }).should("have.attr", "aria-checked", "false");
			cy.screenshot(`pr-screens/1422-after-${theme}`, { capture: "viewport" });

			cy.get(CHECKBOX).click();
			cy.pickToday('[data-cy="accounting-export-from"]');
			cy.pickToday('[data-cy="accounting-export-to"]');
			cy.intercept("GET", "**/api/accounting-export*").as("export");
			cy.get('[data-cy="accounting-export-download"]').click();
			cy.wait("@export").its("request.url").should("include", "includeImported=true");

			cy.get('[data-cy="accounting-export-include-imported-field"]').invoke("remove");
			cy.screenshot(`pr-screens/1422-before-${theme}`, { capture: "viewport" });
		});
	}
});
