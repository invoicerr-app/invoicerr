export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * The whole journey of a company established in the United States: onboarding, a client with a state
 * and a ZIP code, an invoice with sales tax, its PDF and email, then a credit note.
 *
 * Seller in Austin, TX and buyer in Dallas, TX: a domestic sale the seller has nexus for. The lines
 * type 6.25% (the Texas base rate), 8.25% and 0%. A line with no rate has a test of its own.
 * Net 1,300.00 + tax 62.50 + 16.50 + 0.00 = 1,379.00.
 *
 * Checks on a rendered page or screen are collected and reported together, so one run names every
 * wrong detail instead of stopping at the first one. Each test also rebuilds what it needs through the
 * API when an earlier one failed, so one defect does not hide the next ones.
 */
const usApi = Cypress.env("apiUrl") as string;

const SELLER_NAME = "Lone Star Consulting LLC";
const SELLER_EIN = "12-3456789";
const BUYER_NAME = "Trinity River Supplies Inc";
const BUYER_EMAIL = "ap@trinity-river.example.com";
const EXEMPT_NAME = "Hill Country Resale Co";
const EXEMPT_CERTIFICATE = "TX-RESALE-778899";

const VAT_WORDING = /\bVAT\b/;
/** A sales tax total line at any rate above 0%. */
const TAXED_LINE = /Sales tax (\([A-Z]+\) )?(?!0(\.0+)?%)\d+(\.\d+)?% on/i;

interface Check {
	what: string;
	ok: boolean;
	found?: string;
}

/** Fails once, naming every check that did not hold. */
function expectAll(subject: string, checks: Check[], context = "") {
	const failed = checks
		.filter((check) => !check.ok)
		.map((check) => `- ${check.what}${check.found ? ` (found: ${check.found})` : ""}`);
	if (failed.length > 0) {
		throw new Error(`${subject}: ${failed.length} check(s) failed\n${failed.join("\n")}\n\n${context}`);
	}
}

const has = (text: string, expected: string): Check => ({ what: `shows "${expected}"`, ok: text.includes(expected) });

function lacks(text: string, pattern: RegExp, what: string): Check {
	const match = pattern.exec(text);
	return {
		what,
		ok: !match,
		found: match ? `"...${text.slice(Math.max(0, match.index - 40), match.index + 60)}..."` : undefined,
	};
}

/** A sales tax total line, with or without the state between the tax name and its rate. */
function hasSalesTax(text: string, rate: string, base: string): Check {
	const line = new RegExp(`Sales tax (\\(TX\\) )?${rate.replace(".", "\\.")}% on ${base} USD`);
	return { what: `shows the ${rate}% sales tax line on ${base} USD`, ok: line.test(text) };
}

const flat = (text: string) => text.replace(/\s+/g, " ");

function pdfText(typeId: string, id: string): Cypress.Chainable<string> {
	return cy
		.request({ url: `${usApi}/api/documents/${id}/pdf?typeId=${typeId}`, encoding: "binary" })
		.then((res) => {
			expect(res.headers["content-type"]).to.include("application/pdf");
			const base64 = Cypress.Buffer.from(res.body as string, "binary").toString("base64");
			return (cy.task("extractPdfText", base64) as Cypress.Chainable<string>).then(flat);
		});
}

/**
 * Texas sits far down a list that scrolls itself back to its focused option, so it cannot be clicked.
 * Reach it with the list's own typeahead and select it from the keyboard.
 */
function pickTexas(trigger: string) {
	cy.get(`[data-cy="${trigger}"]`).click();
	// Focus settles on the list or on one of its options; the typeahead listens to both.
	cy.focused().should(($el) => expect($el.closest('[role="listbox"]')).to.have.length(1));
	cy.focused().type("Texas");
	cy.focused().should("have.attr", "data-cy", `${trigger}-TX`).type("{enter}");
	cy.get(`[data-cy="${trigger}"]`).should("have.attr", "aria-expanded", "false").and("contain.text", "Texas");
}

/** The company the onboarding test creates; the seeded one is switched instead if that test failed. */
function ensureUsCompany() {
	cy.request(`${usApi}/api/company/info`).then(({ body }) => {
		cy.request({
			method: "POST",
			url: `${usApi}/api/company/info`,
			body:
				body.countryCode === "US"
					? { invoiceTransportId: "email" }
					: {
							name: SELLER_NAME,
							country: "United States",
							countryCode: "US",
							companyLaw: null,
							currency: "USD",
							documentLocale: "en-US",
							address: "100 Congress Ave",
							city: "Austin",
							postalCode: "78701",
							state: "TX",
							invoiceTransportId: "email",
							identifiers: [{ scheme: "LEGAL_ID", value: SELLER_EIN }],
						},
		})
			.its("status")
			.should("be.oneOf", [200, 201]);
	});
}

function ensureClient(name: string, email: string, extra: Record<string, unknown> = {}): Cypress.Chainable<string> {
	return cy.request(`${usApi}/api/clients/search?query=${encodeURIComponent(name)}`).then(({ body }) => {
		const existing = (body as { id: string; name: string }[]).find((client) => client.name === name);
		if (existing) return cy.wrap(existing.id);
		return cy
			.request({
				method: "POST",
				url: `${usApi}/api/clients`,
				body: {
					type: "COMPANY",
					name,
					contactEmail: email,
					address: "500 Commerce St",
					city: "Dallas",
					postalCode: "75201",
					state: "TX",
					country: "United States",
					countryCode: "US",
					currency: "USD",
					isActive: true,
					...extra,
				},
			})
			.then((res) => cy.wrap(res.body.id as string));
	});
}

function saveDraft(typeId: string, data: Record<string, unknown>) {
	return cy
		.request({ method: "POST", url: `${usApi}/api/documents/types/${typeId}/actions/save-draft`, body: { data } })
		.then((res) => cy.wrap(res.body.document as { id: string; data: Record<string, unknown> }));
}

function send(typeId: string, id: string, data: Record<string, unknown>) {
	cy.request({
		method: "POST",
		url: `${usApi}/api/documents/types/${typeId}/actions/send`,
		body: { documentId: id, data },
	})
		.its("status")
		.should("be.oneOf", [200, 201]);
	return cy.waitForDocumentStatus(`${usApi}/api/documents/${id}?typeId=${typeId}`, ["sent"]);
}

function invoiceData(client: string) {
	const line = { quantity: 1, unit: "unit", supplyType: "SERVICES" };
	return {
		client,
		issueDate: "2026-12-01",
		dueDate: "2026-12-31",
		currency: "USD",
		lines: [
			{ ...line, description: "Consulting", quantity: 2, unitPrice: 500, vatRate: "6.25" },
			{ ...line, description: "Implementation", unitPrice: 200, vatRate: "8.25" },
			{ ...line, description: "Training material", unitPrice: 100, vatRate: "0" },
		],
	};
}

describe("A United States company, from onboarding to credit note", () => {
	let invoiceId: string;
	let invoiceNumber: string;
	let invoiceRowIds: string[];

	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	it("onboarding creates a US company with a state, a ZIP code and an EIN", () => {
		cy.stubCompanyLookup();
		cy.visit("/dashboard");
		cy.get('[data-cy="sidebar-company-button"]', { timeout: 15000 }).click();
		cy.get('[data-cy="sidebar-create-company-item"]').click();
		cy.selectCountry("onboarding-company-country-input", "United States");
		cy.get('[data-cy="onboarding-country-next-btn"]').click();
		cy.get('[data-cy="onboarding-legalid-input"]', { timeout: 10000 })
			.should("be.visible")
			.and("be.enabled")
			.type(SELLER_EIN);
		cy.get('[data-cy="onboarding-identifier-next-btn"]').click();

		cy.get('[data-cy="onboarding-company-name-input"]', { timeout: 10000 }).clear().type(SELLER_NAME);
		cy.get('[data-cy="onboarding-company-address-input"]').type("100 Congress Ave");
		cy.get('[data-cy="onboarding-company-postalcode-input"]').type("78701");
		cy.get('[data-cy="onboarding-company-city-input"]').type("Austin");
		pickTexas("onboarding-company-state-input");
		cy.get('[data-cy="onboarding-submit-btn"]').click();
		cy.get('[data-cy="onboarding-finish-btn"]', { timeout: 20000 }).click();
		cy.get('[data-cy="onboarding-dialog"]', { timeout: 20000 }).should("not.exist");
		// "Finish" switches the company with a full page load.
		cy.get('[data-cy="sidebar-company-button"]', { timeout: 20000 }).should("contain.text", SELLER_NAME);

		cy.request(`${usApi}/api/company/info`).then(({ body }) => {
			expect(body).to.include({
				name: SELLER_NAME,
				countryCode: "US",
				state: "TX",
				postalCode: "78701",
				currency: "USD",
				documentLocale: "en-US",
			});
		});
	});

	it("the client form saves a client with a state and a ZIP code", () => {
		ensureUsCompany();
		cy.visit("/clients");
		cy.get('[data-cy="client-add-button"]', { timeout: 15000 }).click();
		cy.get('[data-cy="client-dialog"]', { timeout: 10000 }).should("be.visible");
		cy.get('[name="name"]').type(BUYER_NAME);
		cy.selectCountry("client-country-select", "United States");
		cy.get('[name="address"]').type("500 Commerce St");
		cy.get('[name="postalCode"]').type("75201");
		cy.get('[name="city"]').type("Dallas");
		pickTexas("client-state-input");
		cy.get('[name="contacts.0.email"]').type(BUYER_EMAIL);
		cy.get('[data-cy="client-submit"]').click();
		cy.get('[data-cy="client-dialog"]').should("not.exist");

		cy.request(`${usApi}/api/clients/search?query=${encodeURIComponent(BUYER_NAME)}`).then(({ body }) => {
			expect(body[0]).to.include({
				name: BUYER_NAME,
				countryCode: "US",
				state: "TX",
				postalCode: "75201",
				currency: "USD",
			});
		});
	});

	it("the client form of a US company carries no VAT wording", () => {
		ensureUsCompany();
		cy.visit("/clients");
		cy.get('[data-cy="client-add-button"]', { timeout: 15000 }).click();
		cy.get('[data-cy="client-dialog"]', { timeout: 10000 }).should("be.visible");
		cy.selectCountry("client-country-select", "United States");
		cy.get('[data-cy="client-identifier-SALES_TAX_EXEMPTION"]', { timeout: 10000 }).should("exist");
		cy.get('[data-cy="client-dialog"]')
			.invoke("prop", "innerText")
			.then((text: string) => {
				expectAll("Client form", [lacks(flat(text), VAT_WORDING, 'never says "VAT"')]);
			});
	});

	it("the invoice editor of a US company names the tax sales tax, never VAT", () => {
		ensureUsCompany();
		ensureClient(BUYER_NAME, BUYER_EMAIL);
		cy.visit("/documents/invoice");
		cy.get('[data-cy="document-create-button"]', { timeout: 15000 }).click();
		cy.get('[data-cy="document-create-dialog"]', { timeout: 15000 }).should("be.visible");
		cy.pickDocumentClient();
		cy.pickToday('[data-cy="document-field-issueDate-input"]');
		cy.pickDocumentFieldOption("currency", "usd");
		cy.get('[data-cy="document-field-lines-add-row"]').click();
		cy.get('[data-cy="document-field-lines-row-0"]').should("exist");
		cy.get('input[name="lines.0.quantity"]').clear().type("1");
		cy.get('input[name="lines.0.unitPrice"]').clear().type("100");
		// A blank rate is only set on send, so the editor's total carries no tax yet.
		cy.get('[data-cy="document-totals-gross"]').should("contain.text", "$100.00");
		cy.get('[data-cy="document-create-dialog"]')
			.invoke("prop", "innerText")
			.then((text: string) => {
				expectAll("Invoice editor", [
					{ what: 'says "sales tax"', ok: /sales tax/i.test(text), found: flat(text) },
					lacks(flat(text), VAT_WORDING, 'never says "VAT"'),
				]);
			});
	});

	it("a line with no rate gets the Texas base rate", () => {
		ensureUsCompany();
		ensureClient(BUYER_NAME, BUYER_EMAIL).then((client) => {
			const line = { description: "Consulting", quantity: 1, unit: "unit", unitPrice: 100, supplyType: "SERVICES" };
			saveDraft("invoice", { ...invoiceData(client), lines: [line] }).then((draft) => {
				send("invoice", draft.id, draft.data).then((doc) => {
					expect(String((doc.data.lines as { vatRate: string }[])[0].vatRate)).to.eq("6.25");
				});
			});
		});
	});

	it("an invoice is sent with sales tax per line and the right total", () => {
		ensureUsCompany();
		cy.clearEmails();
		ensureClient(BUYER_NAME, BUYER_EMAIL).then((client) => {
			saveDraft("invoice", invoiceData(client)).then((draft) => {
				send("invoice", draft.id, draft.data).then((doc) => {
					invoiceId = draft.id;
					invoiceNumber = doc.displayNumber as string;
					const lines = doc.data.lines as { $rowId: string; vatRate: string }[];
					invoiceRowIds = lines.map((line) => line.$rowId);
					expect(lines.map((line) => String(line.vatRate))).to.deep.eq(["6.25", "8.25", "0"]);
					cy.request(`${usApi}/api/documents/${invoiceId}/settlement?typeId=invoice`)
						.its("body.totals.grossMinor")
						.should("eq", 137900);
				});
			});
		});
	});

	it("the invoice PDF reads as a United States invoice", () => {
		expect(invoiceId, "needs the invoice of the previous test").to.be.a("string");
		pdfText("invoice", invoiceId).then((text) => {
			expectAll("Invoice PDF", [
				has(text, invoiceNumber),
				has(text, SELLER_NAME),
				has(text, "Austin, TX 78701"),
				has(text, `EIN: ${SELLER_EIN}`),
				has(text, BUYER_NAME),
				has(text, "Dallas, TX 75201"),
				has(text, "12/01/2026"),
				has(text, "12/31/2026"),
				has(text, "Payment terms: Net 30"),
				hasSalesTax(text, "6.25", "1,000.00"),
				hasSalesTax(text, "8.25", "200.00"),
				has(text, "62.50 USD"),
				has(text, "16.50 USD"),
				has(text, "1,379.00 USD"),
				has(text, "Remit to"),
				{ what: 'names the state on the sales tax lines ("TX")', ok: /Sales tax[^$]{0,20}\bTX\b/i.test(text) },
				lacks(text, VAT_WORDING, 'never says "VAT"'),
				lacks(text, /reverse charge|intra-?community|\bIBAN\b|\bSEPA\b/i, "carries no EU wording"),
				lacks(text, /\b\d{4}-\d{2}-\d{2}T|\b2026-12-\d{2}\b/, "prints no ISO date"),
			], text);
		});
	});

	it("the invoice email and the invoice screen read as a United States invoice", () => {
		expect(invoiceId, "needs the invoice of the send test").to.be.a("string");
		cy.visit("/documents/invoice");
		cy.openDocument(invoiceId);
		cy.get('[data-cy="document-totals-gross"]', { timeout: 15000 }).should("exist");
		cy.get('[data-cy="document-detail-page"]')
			.invoke("prop", "innerText")
			.then((raw: string) => {
				const screen = flat(raw);
				cy.getLastEmail().then((message: any) => {
					const email = flat(`${message.Subject} ${message.Text}`);
					expect(message.To?.[0]?.Address).to.eq(BUYER_EMAIL);
					expectAll("Invoice screen and email", [
						{ what: 'screen shows "$1,379.00"', ok: screen.includes("$1,379.00") },
						{ what: "screen names the sales tax", ok: /sales tax/i.test(screen) },
						lacks(screen, VAT_WORDING, 'screen never says "VAT"'),
						{ what: 'email shows "1,379.00 USD"', ok: email.includes("1,379.00 USD"), found: email },
						lacks(email, VAT_WORDING, 'email never says "VAT"'),
					]);
				});
			});
	});

	it("a credit note refunds the first line with its sales tax", () => {
		expect(invoiceId, "needs the invoice of the send test").to.be.a("string");
		cy.clearEmails();
		saveDraft("credit-note", {
			invoice: invoiceId,
			correctedLines: [invoiceRowIds[0]],
			issueDate: "2026-12-10",
			currency: "USD",
			reason: "Consulting refunded.",
		}).then((draft) => {
			send("credit-note", draft.id, draft.data).then((note) => {
				cy.request(`${usApi}/api/documents/${invoiceId}/settlement?typeId=invoice`)
					.its("body")
					.then((settlement) => {
						// 1,379.00 - (1,000.00 + 62.50)
						expect(JSON.stringify(settlement)).to.include('"outstandingMinor":31650');
					});
				pdfText("credit-note", draft.id).then((text) => {
					expectAll("Credit note PDF", [
						has(text, note.displayNumber as string),
						has(text, invoiceNumber),
						has(text, SELLER_NAME),
						has(text, `EIN: ${SELLER_EIN}`),
						has(text, "Austin, TX 78701"),
						has(text, BUYER_NAME),
						has(text, "Dallas, TX 75201"),
						has(text, "12/10/2026"),
						hasSalesTax(text, "6.25", "1,000.00"),
						has(text, "1,062.50 USD"),
						lacks(text, VAT_WORDING, 'never says "VAT"'),
						lacks(text, /\b2026-12-\d{2}\b/, "prints no ISO date"),
					], text);
				});
			});
		});
	});

	it("an exempt customer is charged no sales tax, on the invoice and on its credit note", () => {
		ensureUsCompany();
		ensureClient(EXEMPT_NAME, "ap@hill-country.example.com", {
			identifiers: [{ scheme: "SALES_TAX_EXEMPTION", value: EXEMPT_CERTIFICATE }],
		}).then((client) => {
			saveDraft("invoice", invoiceData(client)).then((draft) => {
				send("invoice", draft.id, draft.data).then((doc) => {
					const rowIds = (doc.data.lines as { $rowId: string }[]).map((line) => line.$rowId);
					// The net amounts are also printed on a taxed document, so check the gross itself.
					cy.request(`${usApi}/api/documents/${draft.id}/settlement?typeId=invoice`)
						.its("body.totals.grossMinor")
						.should("eq", 130000);
					pdfText("invoice", draft.id).then((invoiceText) => {
						saveDraft("credit-note", {
							invoice: draft.id,
							correctedLines: [rowIds[0]],
							issueDate: "2026-12-10",
							currency: "USD",
						}).then((noteDraft) => {
							send("credit-note", noteDraft.id, noteDraft.data).then(() => {
								cy.request(`${usApi}/api/documents/${draft.id}/settlement?typeId=invoice`)
									.its("body")
									.then((settlement) => {
										// 1,300.00 - 1,000.00
										expect(JSON.stringify(settlement)).to.include('"outstandingMinor":30000');
									});
								pdfText("credit-note", noteDraft.id).then((noteText) => {
									expectAll("Exempt customer", [
										{ what: "invoice totals 1,300.00 USD", ok: invoiceText.includes("1,300.00 USD") },
										{ what: "invoice prints the certificate", ok: invoiceText.includes(EXEMPT_CERTIFICATE) },
										{ what: "credit note totals 1,000.00 USD", ok: noteText.includes("1,000.00 USD") },
										{ what: "credit note prints the certificate", ok: noteText.includes(EXEMPT_CERTIFICATE) },
										lacks(invoiceText, TAXED_LINE, "invoice charges no sales tax"),
										lacks(noteText, TAXED_LINE, "credit note charges no sales tax"),
										lacks(noteText, /1,062\.50 USD/, "credit note refunds no sales tax"),
										lacks(invoiceText, VAT_WORDING, 'invoice never says "VAT"'),
										lacks(noteText, VAT_WORDING, 'credit note never says "VAT"'),
									]);
								});
							});
						});
					});
				});
			});
		});
	});
});
