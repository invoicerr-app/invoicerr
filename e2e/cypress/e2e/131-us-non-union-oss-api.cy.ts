export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A company established in the United States, registered for the EU non-Union One-Stop-Shop scheme,
 * invoices a consumer in Germany entirely through the API: create the draft, send it by email, fetch
 * the PDF. Every assertion reads back what the backend stored or delivered, never the request it was
 * given.
 *
 * The seeded company is switched to the United States, the same "mutate the seeded company, never
 * create a second one" convention 105-numbering-formats-per-country.cy.ts follows for Italy. Its
 * declaration names Ireland as the Member State of identification. The consumer is a private person
 * in Germany with no VAT number, which is what makes the buyer B2C. Under the scheme the line carries
 * the VAT of the consumer's Member State at the rate the caller set, so the totals below are German
 * VAT: 19% on the first line, 7% on the second, both rates of Germany's own catalog.
 */
const api = Cypress.env("apiUrl");

const CONSUMER_EMAIL = "verbraucher@example.com";

function switchCompanyToUnitedStates() {
	cy.request({
		method: "POST",
		url: `${api}/api/company/info`,
		body: {
			name: "Acme Software Inc",
			country: "United States",
			countryCode: "US",
			// The seeded French legal form means nothing in the United States, whose catalog asks for none.
			companyLaw: null,
			currency: "EUR",
			invoiceTransportId: "email",
			nonUnionOssMemberState: "IE",
			identifiers: [{ scheme: "LEGAL_ID", value: "12-3456789" }],
		},
	})
		.its("status")
		.should("be.oneOf", [200, 201]);
}

function createGermanConsumer() {
	return cy
		.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				type: "INDIVIDUAL",
				contactFirstname: "Lena",
				contactLastname: "Verbraucher",
				address: "Alexanderplatz 1",
				postalCode: "10178",
				city: "Berlin",
				country: "Germany",
				countryCode: "DE",
				currency: "EUR",
				isActive: true,
				contacts: [{ firstName: "Lena", lastName: "Verbraucher", email: CONSUMER_EMAIL, isPrimary: true }],
			},
		})
		.then((res) => {
			expect(res.status, "German consumer created").to.be.oneOf([200, 201]);
			return res.body.id as string;
		});
}

/** The downloaded PDF's text, as `pdfjs-dist` reads it. */
function downloadPdfText(invoiceId: string): Cypress.Chainable<string> {
	return cy
		.request({ url: `${api}/api/documents/${invoiceId}/pdf?typeId=invoice`, encoding: "binary" })
		.then((res) => {
			expect(res.status, "PDF downloaded").to.eq(200);
			expect(res.headers["content-type"]).to.include("application/pdf");
			const base64 = Cypress.Buffer.from(res.body as string, "binary").toString("base64");
			return cy.task("extractPdfText", base64) as Cypress.Chainable<string>;
		});
}

describe("A United States company invoices an EU consumer under the non-Union One-Stop-Shop, through the API", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		switchCompanyToUnitedStates();
	});

	beforeEach(() => {
		cy.login();
	});

	it("the company declaration is stored normalized, and a code outside the EU is refused", () => {
		cy.request({ url: `${api}/api/company/info` })
			.its("body")
			.then((company) => {
				expect(company.countryCode).to.eq("US");
				expect(company.nonUnionOssMemberState).to.eq("IE");
			});

		cy.request({
			method: "POST",
			url: `${api}/api/company/info`,
			body: { nonUnionOssMemberState: "US" },
			failOnStatusCode: false,
		})
			.its("status")
			.should("eq", 400);

		cy.request({ url: `${api}/api/company/info` })
			.its("body.nonUnionOssMemberState")
			.should("eq", "IE");
	});

	it("creates, numbers, sends by email and renders the invoice, taxed at the German rates", () => {
		cy.clearEmails();

		createGermanConsumer().then((clientId) => {
			const data = {
				client: clientId,
				issueDate: "2026-12-01",
				dueDate: "2026-12-31",
				currency: "EUR",
				lines: [
					{
						description: "Software subscription",
						quantity: 1,
						unit: "unit",
						unitPrice: 100,
						vatRate: "19",
						supplyType: "SERVICES",
					},
					{
						description: "E-book",
						quantity: 1,
						unit: "unit",
						unitPrice: 50,
						vatRate: "7",
						supplyType: "SERVICES",
					},
				],
			};

			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/save-draft`,
				body: { data },
			}).then((saved) => {
				expect(saved.status, "draft saved").to.be.oneOf([200, 201]);
				const invoiceId = saved.body?.document?.id as string;
				expect(invoiceId).to.be.a("string");

				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/invoice/actions/send`,
					body: { documentId: invoiceId, data: saved.body?.document?.data },
				})
					.its("status")
					.should("be.oneOf", [200, 201]);

				cy.waitForDocumentStatus(`${api}/api/documents/${invoiceId}?typeId=invoice`, ["sent"]).then(
					(doc) => {
						const displayNumber = doc.displayNumber as string;
						expect(displayNumber, "the United States invoice number format").to.match(
							/^INVOICE-\d{4}-\d{4}$/,
						);

						// The stored lines carry the rate the caller set, as German VAT.
						const lines = doc.data.lines as { vatRate: string }[];
						expect(lines.map((l) => String(l.vatRate))).to.deep.eq(["19", "7"]);

						// 100.00 + 19.00 + 50.00 + 3.50
						cy.request({ url: `${api}/api/documents/${invoiceId}/settlement?typeId=invoice` })
							.its("body.totals.grossMinor")
							.should("eq", 17250);

						downloadPdfText(invoiceId).then((text) => {
							expect(text).to.contain(displayNumber);
							expect(text).to.contain("Acme Software Inc");
							expect(text).to.contain("Verbraucher");
						});

						cy.getLastEmail().then((message: any) => {
							expect(message.To?.[0]?.Address, "sent to the consumer").to.eq(CONSUMER_EMAIL);
							expect(message.Attachments, "the invoice PDF, once").to.have.length(1);
							expect(message.Attachments[0].FileName).to.eq(`${displayNumber}.pdf`);
							expect(message.Attachments[0].ContentType).to.eq("application/pdf");
						});
					},
				);
			});
		});
	});
});
