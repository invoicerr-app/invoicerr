export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * Which payment provider the client portal's Pay button uses when the company never picked one.
 * Screenshots land under `pr-screens/140-*` (the `pr-screenshots-shard-*` artifact).
 */
import { FRENCH_BUYER_IDENTIFIERS } from "../fixtures/identifiers";

const api = Cypress.env("apiUrl");

function connect(providerId: string, config: Record<string, string>) {
	cy.request({
		method: "PUT",
		url: `${api}/api/company/channels/${providerId}`,
		body: { environment: "TEST", config },
	});
}

function createSentInvoice(clientId: string) {
	const data = {
		client: clientId,
		issueDate: "2026-08-31",
		dueDate: "2026-09-30",
		currency: "EUR",
		lines: [{ description: "Conseil", quantity: 1, unit: "hour", unitPrice: 100, vatRate: "20" }],
	};
	return cy
		.request({ method: "POST", url: `${api}/api/documents/types/invoice/actions/save-draft`, body: { data } })
		.then((saved) => {
			const id = saved.body?.document?.id as string;
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/send`,
				body: { documentId: id, data },
			});
			cy.waitForDocumentStatus(`${api}/api/documents/${id}?typeId=invoice`, ["sent"]);
			return cy.wrap(id);
		});
}

function setTheme(theme: "light" | "dark") {
	cy.window().then((win) => {
		win.document.documentElement.classList.remove("light", "dark");
		win.document.documentElement.classList.add(theme);
	});
}

/** One screen in both themes, on desktop and on a phone. */
function capture(name: string) {
	for (const [device, width, height] of [
		["desktop", 1280, 720],
		["phone", 375, 812],
	] as const) {
		cy.viewport(width, height);
		for (const theme of ["light", "dark"] as const) {
			setTheme(theme);
			cy.screenshot(`pr-screens/140-${name}-${theme}-${device}`, { capture: "viewport", overwrite: true });
		}
	}
	setTheme("light");
	cy.viewport(1280, 720);
}

describe("Portal Pay button and the payment provider in use", () => {
	let invoiceId: string;
	let portalToken: string;

	before(() => {
		cy.login();
		cy.request({ method: "POST", url: `${api}/api/company/info`, body: { invoiceTransportId: "email" } });
		cy.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: "Pay Button SARL",
				contactEmail: "pay-button@example.com",
				currency: "EUR",
				country: "FR",
				address: "1 Rue du Portail",
				city: "Paris",
				postalCode: "75001",
				isActive: true,
				type: "COMPANY",
				identifiers: FRENCH_BUYER_IDENTIFIERS,
			},
		}).then(({ body }) => {
			createSentInvoice(body.id).then((id: string) => {
				invoiceId = id;
			});
			cy.request({ method: "POST", url: `${api}/api/clients/${body.id}/portal-access` }).then((res) => {
				portalToken = res.body.token;
			});
		});
	});

	beforeEach(() => {
		cy.login();
	});

	function openSettings() {
		cy.visit("/settings/payments");
		cy.get('[data-cy="payment-active-provider-card"]', { timeout: 15000 }).should("be.visible");
	}

	function openPortal() {
		cy.visit(`/portal/${portalToken}`);
		cy.get(`[data-cy="portal-document-row-${invoiceId}"]`, { timeout: 15000 }).should("be.visible");
	}

	it("Mollie alone", () => {
		connect("mollie", { apiKey: "test_e2e_fake_api_key" });
		openSettings();
		capture("settings-mollie-only");
	});

	it("Mollie and PayPal, none chosen", () => {
		connect("paypal", {
			clientId: "e2e-fake-client-id",
			clientSecret: "e2e-fake-client-secret",
			webhookId: "WH-E2E-FAKE",
			environment: "sandbox",
		});
		openSettings();
		capture("settings-two-providers");
		openPortal();
		capture("portal-two-providers");
	});
});
