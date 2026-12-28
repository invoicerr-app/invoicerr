export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A payment on an imported invoice may already have been declared by the tool it came from, so it is
 * recorded only once that question is answered. A French company large enough to be under
 * e-reporting, and a private client paying a service: the payment is declarable, and since no
 * platform is connected, a declaration that IS sent shows as blocked without leaving the server.
 */
const api = Cypress.env("apiUrl");

const dialog = () => cy.get('[data-cy="document-action-params-dialog"]');
const question = () => cy.get('[data-cy="declaration-question-dialog"]', { timeout: 15000 });

function paymentsOf(invoiceId: string): Cypress.Chainable<unknown[]> {
	return cy
		.request({ url: `${api}/api/documents/${invoiceId}/settlement?typeId=invoice` })
		.its("body.payments");
}

/** The declaration job runs on the queue, so the journal is polled. */
function expectDeclaration(invoiceId: string, statusCode: string, attemptsLeft = 20) {
	cy.request({ url: `${api}/api/documents/declarations` }).then((res) => {
		const rows = (res.body.declarations as { documentId: string; statusCode: string }[]).filter(
			(row) => row.documentId === invoiceId,
		);
		if (rows.length === 0 && attemptsLeft > 0) {
			cy.wait(500);
			expectDeclaration(invoiceId, statusCode, attemptsLeft - 1);
			return;
		}
		expect(rows.map((row) => row.statusCode)).to.deep.equal([statusCode]);
	});
}

function importInvoice(clientId: string, originalNumber: string): Cypress.Chainable<string> {
	return cy.fixture("received-invoices/supplier-invoice-plain.pdf", "base64").then((base64) =>
		cy.window().then((win) => {
			const formData = new win.FormData();
			formData.append("file", Cypress.Blob.base64StringToBlob(base64, "application/pdf"), "old.pdf");
			const upload = win
				.fetch(`${api}/api/documents/attachments/upload`, {
					method: "POST",
					credentials: "include",
					body: formData,
				})
				.then((res) => res.json());
			return cy.wrap(upload, { timeout: 15000 }).then((originalFile) =>
				cy
					.request({
						method: "POST",
						url: `${api}/api/documents/types/invoice/import`,
						body: {
							data: {
								client: clientId,
								issueDate: "2026-10-01",
								dueDate: "2026-10-31",
								currency: "EUR",
								lines: [
									{
										description: "Consulting",
										quantity: 1,
										unit: "day",
										unitPrice: 100,
										vatRate: "20",
										supplyType: "SERVICES",
									},
								],
							},
							originalNumber,
							transmissionEvidence: {},
							originalFile,
						},
					})
					.then((res) => res.body.id as string),
			);
		}),
	);
}

function openPaymentDialog(invoiceId: string) {
	cy.visit("/documents/invoice");
	cy.openDocument(invoiceId);
	cy.runDocumentAction("record-payment");
	dialog().should("be.visible");
	dialog().find('[data-cy="document-field-amount-input"]').clear({ force: true }).type("120", { force: true });
}

describe("A payment on an imported invoice asks whether it was already declared", () => {
	let alreadyDeclaredId: string;
	let toDeclareId: string;

	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.visit("/dashboard");
		cy.request({
			method: "POST",
			url: `${api}/api/company/info`,
			body: { reportingProfile: { sizeCategory: "LARGE", vatGroupMember: "NOT_MEMBER" } },
		});
		cy.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: "Jeanne Martin",
				contactFirstname: "Jeanne",
				contactLastname: "Martin",
				contactEmail: "jeanne.martin@example.com",
				currency: "EUR",
				country: "France",
				countryCode: "FR",
				address: "1 Rue de l'Historique",
				city: "Paris",
				postalCode: "75001",
				isActive: true,
				type: "INDIVIDUAL",
			},
		}).then((res) => {
			importInvoice(res.body.id, "OLD-2026-0001").then((id) => {
				alreadyDeclaredId = id;
			});
			importInvoice(res.body.id, "OLD-2026-0002").then((id) => {
				toDeclareId = id;
			});
		});
	});

	beforeEach(() => {
		cy.login();
		cy.viewport(1440, 900);
	});

	it("records nothing through the API without the answer", () => {
		cy.request({ url: `${api}/api/documents/${alreadyDeclaredId}?typeId=invoice` }).then((doc) => {
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/record-payment`,
				body: {
					documentId: alreadyDeclaredId,
					data: doc.body.data,
					params: { amount: 120, currency: "EUR", paidAt: "2026-10-05" },
				},
				failOnStatusCode: false,
			}).then((res) => {
				expect(res.status).to.eq(400);
				expect(res.body.code).to.eq("DECLARATION_ANSWER_REQUIRED");
			});
		});
		paymentsOf(alreadyDeclaredId).should("have.length", 0);
	});

	it("asks in the interface, and sends nothing when it was already declared", () => {
		openPaymentDialog(alreadyDeclaredId);
		// Unchanged by this feature: before it, confirming here recorded and declared the payment.
		cy.screenshot("pr-screens/1520-before-payment-dialog", { capture: "viewport" });
		cy.get('[data-cy="document-action-params-confirm"]').click();

		question().should("be.visible");
		cy.screenshot("pr-screens/1520-after-question-desktop", { capture: "viewport" });
		cy.viewport(390, 844);
		question().should("be.visible");
		cy.screenshot("pr-screens/1520-after-question-phone", { capture: "viewport" });
		cy.viewport(1440, 900);
		paymentsOf(alreadyDeclaredId).should("have.length", 0);

		// Cancelling keeps the payment dialog open and records nothing.
		cy.get('[data-cy="declaration-question-cancel"]').click();
		dialog().should("be.visible");
		paymentsOf(alreadyDeclaredId).should("have.length", 0);

		cy.get('[data-cy="document-action-params-confirm"]').click();
		cy.get('[data-cy="declaration-question-declared"]').click();
		dialog().should("not.exist");
		paymentsOf(alreadyDeclaredId).should("have.length", 1);
		expectDeclaration(alreadyDeclaredId, "report:not-required");
	});

	it("declares as usual when it was not declared", () => {
		openPaymentDialog(toDeclareId);
		cy.get('[data-cy="document-action-params-confirm"]').click();
		cy.get('[data-cy="declaration-question-declare"]').click();
		dialog().should("not.exist");
		paymentsOf(toDeclareId).should("have.length", 1);
		expectDeclaration(toDeclareId, "report:blocked");

		cy.visit("/declarations");
		cy.get('[data-cy="declarations-table"]', { timeout: 20000 })
			.should("contain.text", "Not required")
			.and("contain.text", "Blocked");
		cy.screenshot("pr-screens/1520-after-declarations", { capture: "viewport" });
	});
});
