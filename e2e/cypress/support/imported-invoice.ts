const api = Cypress.env("apiUrl");

/** A French company under e-reporting and a private client: a paid service is then declarable. */
export function createDeclarableClient(): Cypress.Chainable<string> {
	cy.request({
		method: "POST",
		url: `${api}/api/company/info`,
		body: { reportingProfile: { sizeCategory: "LARGE", vatGroupMember: "NOT_MEMBER" } },
	});
	return cy.request({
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
	}).then((res) => res.body.id as string);
}

export function importInvoice(clientId: string, originalNumber: string): Cypress.Chainable<string> {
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
