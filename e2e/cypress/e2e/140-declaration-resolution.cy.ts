export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * A blocked or failed declaration is retried or marked as done from the Declarations screen. Same
 * world as 139: a private client paying an imported invoice with no platform connected, so every
 * declaration that is sent ends blocked without leaving the server.
 */
const api = Cypress.env("apiUrl");

interface Row {
	id: string;
	documentId: string;
	statusCode: string;
	resolvable: boolean;
	actorName: string | null;
	payment: { amountMinor: number } | null;
}

function rowsOf(invoiceId: string): Cypress.Chainable<Row[]> {
	return cy
		.request({ url: `${api}/api/documents/declarations` })
		.then((res) => (res.body.declarations as Row[]).filter((row) => row.documentId === invoiceId));
}

/** The declaration job runs on the queue, so the journal is polled. */
function waitForRows(invoiceId: string, count: number, attemptsLeft = 30): Cypress.Chainable<Row[]> {
	return rowsOf(invoiceId).then((rows) => {
		if (rows.length < count && attemptsLeft > 0) {
			cy.wait(500);
			return waitForRows(invoiceId, count, attemptsLeft - 1);
		}
		expect(rows).to.have.length(count);
		return cy.wrap(rows);
	});
}

function retry(rowId: string, body: Record<string, unknown> = {}) {
	return cy.request({
		method: "POST",
		url: `${api}/api/documents/declarations/${rowId}/retry`,
		body,
		failOnStatusCode: false,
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

function recordPayment(invoiceId: string) {
	cy.request({ url: `${api}/api/documents/${invoiceId}?typeId=invoice` }).then((doc) => {
		cy.request({
			method: "POST",
			url: `${api}/api/documents/types/invoice/actions/record-payment`,
			body: {
				documentId: invoiceId,
				data: doc.body.data,
				params: { amount: 120, currency: "EUR", paidAt: "2026-10-05", alreadyDeclared: false },
			},
		});
	});
}

function setTheme(theme: "light" | "dark") {
	cy.window().then((win) => win.localStorage.setItem("vite-ui-theme", theme));
}

function openDeclarations(width = 1280, height = 720) {
	cy.viewport(width, height);
	cy.visit("/declarations");
	if (width > 768) cy.contains("Acme Corp").should("be.visible");
	cy.get('[data-cy="declarations-table"]', { timeout: 20000 }).should("exist");
}

function capture(name: string) {
	cy.get('[data-cy="declaration-error"]').first().scrollIntoView();
	cy.screenshot(`pr-screens/${name}`, { capture: "viewport" });
}

describe("A blocked declaration is retried or marked as done", () => {
	let invoiceId: string;
	let cancelledId: string;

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
				invoiceId = id;
				recordPayment(id);
				waitForRows(id, 1);
			});
			importInvoice(res.body.id, "OLD-2026-0002").then((id) => {
				cancelledId = id;
				recordPayment(id);
				waitForRows(id, 1);
			});
		});
	});

	beforeEach(() => {
		cy.login();
		cy.viewport(1280, 720);
	});

	it("names the payment and offers both actions, in both themes and on a phone", () => {
		openDeclarations();
		cy.get('[data-cy="declaration-payment"]').should("have.length", 2).first().should("contain.text", "120");
		cy.get('[data-cy="declaration-retry"]').should("have.length", 2);
		cy.get('[data-cy="declaration-mark-done"]').should("have.length", 2);
		capture("1569-after-declarations");
		openDeclarations(390, 844);
		capture("1569-after-declarations-phone");
		setTheme("dark");
		openDeclarations();
		cy.get("html").should("have.class", "dark");
		capture("1569-after-declarations-dark");
		setTheme("light");
	});

	it("refuses to retry an imported invoice without the answer", () => {
		waitForRows(invoiceId, 1).then(([row]) => {
			retry(row.id).then((res) => {
				expect(res.status).to.eq(400);
				expect(res.body.code).to.eq("DECLARATION_ANSWER_REQUIRED");
			});
		});
		waitForRows(invoiceId, 1);
	});

	it("refuses to retry a cancelled payment", () => {
		cy.request({ url: `${api}/api/documents/${cancelledId}/settlement?typeId=invoice` }).then((res) => {
			cy.request({
				method: "POST",
				url: `${api}/api/payment-ledger/payments/${res.body.payments[0].id}/reverse`,
				body: { reason: "Entered twice" },
			});
		});
		waitForRows(cancelledId, 1).then(([row]) => {
			retry(row.id, { alreadyDeclared: false }).its("status").should("eq", 400);
		});
		waitForRows(cancelledId, 1);
	});

	it("asks, retries, and shows the new failure as its own line", () => {
		openDeclarations();
		waitForRows(invoiceId, 1).then(([first]) => {
			const firstRow = () => cy.get(`[data-cy="declaration-row-${first.id}"]`);
			firstRow().find('[data-cy="declaration-retry"]').click();
			cy.get('[data-cy="declaration-question-dialog"]', { timeout: 15000 }).should("be.visible");
			cy.screenshot("pr-screens/1569-after-retry-question", { capture: "viewport" });
			cy.get('[data-cy="declaration-question-cancel"]').click();
			waitForRows(invoiceId, 1);

			firstRow().find('[data-cy="declaration-retry"]').click();
			cy.get('[data-cy="declaration-question-declare"]').click();
			waitForRows(invoiceId, 3).then((rows) => {
				expect(rows.map((row) => row.statusCode).sort()).to.deep.equal([
					"report:blocked",
					"report:blocked",
					"report:retried",
				]);
				expect(rows.filter((row) => row.resolvable)).to.have.length(1);
				expect(rows.find((row) => row.resolvable)?.id).not.to.eq(first.id);
				// The superseded line can no longer be acted on.
				retry(first.id, { alreadyDeclared: false }).its("status").should("eq", 409);
			});
		});
	});

	it("marks it as done, naming the person, and clears the invoice's declaration issue", () => {
		openDeclarations();
		waitForRows(invoiceId, 3).then((rows) => {
			const open = rows.find((row) => row.resolvable) as Row;
			cy.get(`[data-cy="declaration-row-${open.id}"]`).find('[data-cy="declaration-mark-done"]').click();
			cy.get('[data-cy="declaration-mark-done-dialog-confirm"]').should("be.visible");
			cy.screenshot("pr-screens/1569-after-mark-done-confirm", { capture: "viewport" });
			cy.get('[data-cy="declaration-mark-done-dialog-confirm"]').click();
			waitForRows(invoiceId, 4).then((after) => {
				const done = after.find((row) => row.statusCode === "report:marked-done") as Row;
				expect(done.actorName).to.be.a("string").and.not.be.empty;
				expect(after.some((row) => row.resolvable)).to.eq(false);
				retry(done.id, { alreadyDeclared: false }).its("status").should("eq", 409);
			});
		});
		cy.get('[data-cy="declarations-table"]').should("contain.text", "Marked as done by");
		capture("1569-after-marked-done");

		cy.visit("/documents/invoice");
		cy.openDocument(invoiceId);
		cy.get('[data-cy="document-conformity-timeline"]').should("contain.text", "Marked as done");
		cy.get(`[data-cy="document-conformity-badge-${invoiceId}"]`).should("not.exist");
	});
});
