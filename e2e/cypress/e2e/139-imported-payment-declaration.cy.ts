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
	dialog().find('[data-cy="document-field-amount-input"]').clear().type("120");
}

function setTheme(theme: "light" | "dark") {
	cy.window().then((win) => win.localStorage.setItem("vite-ui-theme", theme));
}

/** The Declarations table scrolls sideways: brings the reason column into the frame. The window the
 *  suite runs in is 1280 wide, so a wider viewport would be cropped in the shot. */
function captureDeclarations(name: string, width = 1280, height = 720) {
	cy.viewport(width, height);
	cy.visit("/declarations");
	// The company switcher loads after the table; a phone has no sidebar to wait for.
	if (width > 768) cy.contains("Acme Corp").should("be.visible");
	cy.get('[data-cy="declarations-table"]', { timeout: 20000 }).should("contain.text", "Not required");
	cy.get('[data-cy="declaration-error"]').first().scrollIntoView();
	cy.screenshot(`pr-screens/${name}`, { capture: "viewport" });
}

/** A one-line statement paying 120.00 EUR, its label naming the invoice. */
function importStatement(originalNumber: string) {
	const csv = ["Date;Montant;Libelle", `05/10/2026;120,00;VIR ${originalNumber}`].join("\n");
	cy.request({
		method: "POST",
		url: `${api}/api/bank-reconciliation/statements`,
		body: {
			fileName: "statement.csv",
			base64: Cypress.Buffer.from(csv).toString("base64"),
			currency: "EUR",
			mapping: {
				dateColumn: "Date",
				amountColumn: "Montant",
				labelColumn: "Libelle",
				dateFormat: "DD/MM/YYYY",
				decimalSeparator: ",",
			},
		},
	});
}

describe("A payment on an imported invoice asks whether it was already declared", () => {
	let alreadyDeclaredId: string;
	let toDeclareId: string;
	let reconciledId: string;
	let clientId: string;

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
			clientId = res.body.id;
			importInvoice(res.body.id, "OLD-2026-0001").then((id) => {
				alreadyDeclaredId = id;
			});
			importInvoice(res.body.id, "OLD-2026-0002").then((id) => {
				toDeclareId = id;
			});
			importInvoice(res.body.id, "OLD-2026-0003").then((id) => {
				reconciledId = id;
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

		// Cancelling keeps the payment dialog open, records nothing, reports no error and hands the
		// keyboard back to the button that asked.
		cy.get('[data-cy="declaration-question-cancel"]').click();
		dialog().should("be.visible");
		cy.focused().should("have.attr", "data-cy", "document-action-params-confirm");
		cy.get("[data-sonner-toast]").should("not.exist");
		paymentsOf(alreadyDeclaredId).should("have.length", 0);

		// Going back while the question is open cancels it too.
		cy.get('[data-cy="document-action-params-confirm"]').click();
		question().should("be.visible");
		cy.go("back");
		cy.get('[data-cy="declaration-question-dialog"]').should("not.exist");
		paymentsOf(alreadyDeclaredId).should("have.length", 0);
		openPaymentDialog(alreadyDeclaredId);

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

	});

	it("asks when a bank statement line is reconciled, and leaves the line alone on cancel", () => {
		importStatement("OLD-2026-0003");
		cy.visit("/bank-reconciliation");
		cy.get('[data-cy^="bank-reconciliation-statement-item-"]', { timeout: 10000 }).click();
		const suggestion = () =>
			cy.get(`[data-cy^="bank-reconciliation-line-suggestion-"][data-cy$="${reconciledId}"]`, {
				timeout: 10000,
			});

		suggestion().click();
		question().should("be.visible");
		cy.screenshot("pr-screens/1520-after-question-bank", { capture: "viewport" });
		cy.get('[data-cy="declaration-question-cancel"]').click();
		cy.get("[data-sonner-toast]").should("not.exist");
		cy.get('[data-cy="bank-reconciliation-line-status-reconciled"]').should("not.exist");
		paymentsOf(reconciledId).should("have.length", 0);

		suggestion().click();
		cy.get('[data-cy="declaration-question-declared"]').click();
		cy.get('[data-cy="bank-reconciliation-line-status-reconciled"]', { timeout: 10000 }).should("exist");
		paymentsOf(reconciledId).should("have.length", 1);
		expectDeclaration(reconciledId, "report:not-required");
	});

	it("shows what was declared and what was not required, in both themes and on a phone", () => {
		captureDeclarations("1520-after-declarations");
		cy.get('[data-cy="declarations-table"]').should("contain.text", "Blocked");
		captureDeclarations("1520-after-declarations-phone", 390, 844);
		setTheme("dark");
		captureDeclarations("1520-after-declarations-dark");
		cy.get("html").should("have.class", "dark");
		setTheme("light");
	});

	it("shows the question in the dark theme", () => {
		cy.visit("/dashboard");
		importInvoice(clientId, "OLD-2026-0004").then((id) => {
			setTheme("dark");
			openPaymentDialog(id);
			cy.get('[data-cy="document-action-params-confirm"]').click();
			question().should("be.visible");
			cy.get("html").should("have.class", "dark");
			cy.screenshot("pr-screens/1520-after-question-dark", { capture: "viewport" });
			cy.get('[data-cy="declaration-question-cancel"]').click();
			setTheme("light");
		});
	});
});
