export {}; // makes this spec a module, not a global script -- see tsconfig.json
import { companyLawFor } from "../fixtures/company-law";

/** Temporary capture spec for the pull request, removed once the screenshots are taken. */
const api = Cypress.env("apiUrl");
const YEAR = new Date().getFullYear();
const FIELD = "domesticReverseChargeCategory";
const FIELD_SELECTOR = `[data-cy="document-field-${FIELD}-input"]`;

function shot(name: string) {
	cy.screenshot(`pr-screens/1311-${name}`, { capture: "viewport", overwrite: true });
}

function seedPortugueseSeller() {
	cy.request({
		method: "POST",
		url: `${api}/api/company/info`,
		body: {
			name: "Acme Corp",
			country: "Portugal",
			countryCode: "PT",
			companyLaw: companyLawFor("PT"),
			invoiceTransportId: "email",
			identifiers: [
				{ scheme: "LEGAL_ID", value: "509442661" },
				{ scheme: "VAT", value: "PT509442661" },
			],
		},
	});
	cy.request({
		method: "PUT",
		url: `${api}/api/company/atcud-series`,
		body: { typeId: "invoice", seriesId: "FT A", validationCode: "E2EFTCODE1" },
	});
}

function saveDraft(type: "COMPANY" | "INDIVIDUAL", name: string) {
	return cy
		.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name,
				contactFirstname: "Ana",
				contactLastname: "Silva",
				contactEmail: "cliente.pt@example.com",
				address: "Avenida da Liberdade 110",
				postalCode: "1250-096",
				city: "Lisboa",
				country: "Portugal",
				countryCode: "PT",
				currency: "EUR",
				isActive: true,
				type,
				identifiers: type === "COMPANY" ? [{ scheme: "LEGAL_ID", value: "501442600" }] : [],
			},
		})
		.then((client) =>
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/save-draft`,
				body: {
					data: {
						client: client.body.id,
						issueDate: `${YEAR}-09-14`,
						dueDate: `${YEAR}-10-14`,
						currency: "EUR",
						lines: [
							{
								description: "Obras de construcao",
								quantity: 1,
								unit: "day",
								unitPrice: 500,
								vatRate: "23",
								[FIELD]: "construction-subcontracting",
							},
						],
					},
				},
			}),
		)
		.then((saved) => ({ id: saved.body.document.id as string, data: saved.body.document.data }));
}

function openWithTheme(path: string, theme: string) {
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem("vite-ui-theme", theme);
		},
	});
}

const VARIANTS = [
	{ name: "light", theme: "light", width: 1280, height: 800 },
	{ name: "dark", theme: "dark", width: 1280, height: 800 },
	{ name: "phone", theme: "light", width: 390, height: 844 },
];

describe("Screenshots: Portuguese domestic reverse charge", () => {
	beforeEach(() => {
		cy.resetAndSeed();
		cy.login();
		seedPortugueseSeller();
	});

	for (const { name, theme, width, height } of VARIANTS) {
		it(`line field, closed and open (${name})`, () => {
			cy.viewport(width, height);
			saveDraft("COMPANY", "Lisboa Construcoes Lda").then(({ id }) => {
				openWithTheme("/documents/invoice", theme);
				cy.openDocument(id);
				cy.get(FIELD_SELECTOR, { timeout: 15000 }).should("contain.text", "Construction works");
				cy.get(FIELD_SELECTOR).scrollIntoView({ offset: { top: -250, left: 0 } });
				cy.wait(500);
				shot(`field-${name}`);
				cy.openSearchSelect(`document-field-${FIELD}-input`);
				cy.get(`[data-cy="document-field-${FIELD}-input-options"]`).should("contain.text", "Housing works");
				cy.wait(500);
				shot(`options-${name}`);
			});
		});

		it(`sent invoice (${name})`, () => {
			cy.viewport(width, height);
			saveDraft("COMPANY", "Lisboa Construcoes Lda").then(({ id, data }) => {
				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/invoice/actions/send`,
					body: { documentId: id, data },
				});
				cy.waitForDocumentStatus(`${api}/api/documents/${id}?typeId=invoice`, ["sent"]);
				openWithTheme("/documents/invoice", theme);
				cy.openDocument(id);
				cy.get('[data-cy="document-detail-amount"]', { timeout: 15000 }).should("be.visible");
				cy.wait(1000);
				shot(`sent-${name}`);
				cy.request({ url: `${api}/api/documents/${id}/pdf?typeId=invoice`, encoding: "binary" }).then((res) => {
					const base64 = Cypress.Buffer.from(res.body, "binary").toString("base64");
					cy.task("extractPdfText", base64).then((text) => {
						expect(String(text).replace(/\s+/g, " ")).to.contain("autoliquida");
					});
				});
			});
		});

		it(`refused for an individual with no VAT number (${name})`, () => {
			cy.viewport(width, height);
			saveDraft("INDIVIDUAL", "Ana Silva").then(({ id }) => {
				openWithTheme("/documents/invoice", theme);
				cy.runDocumentRowAction(id, "send");
				cy.contains("[data-sonner-toast]", "reverse charge", { timeout: 20000 }).should("be.visible");
				cy.wait(500);
				shot(`refused-${name}`);
			});
		});
	}
});
