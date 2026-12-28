export {};
import { VARIANTS, visitVariant } from "../support/screen-variants";

// Temporary: screenshots for the pull request. Removed before it is ready.
const api = Cypress.env("apiUrl");
const phase = Cypress.env("PHASE") as "before" | "after";

const SQL = `
const { Client } = require("pg");
const { documents, events } = JSON.parse(Buffer.from(process.argv[1], "base64").toString());
(async () => {
	const client = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://invoicerr:invoicerr@127.0.0.1:5433/invoicerr_db?schema=public" });
	await client.connect();
	for (const [id, number] of documents) {
		await client.query('UPDATE "DocumentInstance" SET status = $2, "displayNumber" = $3 WHERE id = $1', [id, "sent", number]);
	}
	for (const [index, [documentId, statusCode, subjectKey, reason, observedAt]] of events.entries()) {
		await client.query(
			'INSERT INTO "DocumentAuthorityEvent" (id, "companyId", "documentId", "providerId", "statusCode", reason, "observedAt", "createdAt", "subjectKey") SELECT $1, "companyId", id, $3, $4, $5, $6, $6, $7 FROM "DocumentInstance" WHERE id = $2',
			["screens-" + index, documentId, "fr-pa", statusCode, reason, observedAt, subjectKey],
		);
	}
	await client.end();
})();
`;

function draft(clientId: string) {
	const data = {
		client: clientId,
		issueDate: "2026-03-10",
		dueDate: "2026-04-10",
		currency: "EUR",
		lines: [{ description: "Consulting", quantity: 1, unit: "day", unitPrice: 500, vatRate: "20" }],
	};
	return cy
		.request({ method: "POST", url: `${api}/api/documents/types/invoice/actions/save-draft`, body: { data } })
		.then((saved) => saved.body.document.id as string);
}

const blocked = "The client has no type recorded, so the operation cannot be classified as B2C or B2B.";
const settled = "This obligation starts on 2026-09-01 at the earliest.";
let settledId = "";
let mixedId = "";

describe("Pull request screenshots", { retries: 2 }, () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
		cy.request(`${api}/api/clients`).then(({ body }) => {
			const clientId = (body.clients ?? body)[0].id as string;
			draft(clientId).then((first) => {
				draft(clientId).then((second) => {
					settledId = first;
					mixedId = second;
					const events = [
						[first, "report:blocked", "pay-1", blocked, "2026-12-20T09:00:00Z"],
						[second, "report:blocked", "pay-2", blocked, "2026-12-20T09:05:00Z"],
						[second, "report:blocked", "pay-3", blocked, "2026-12-20T09:10:00Z"],
					];
					if (phase === "after") {
						events.push([first, "report:not-required", "pay-1", settled, "2026-12-28T09:00:00Z"]);
						events.push([second, "report:not-required", "pay-2", settled, "2026-12-28T09:05:00Z"]);
					}
					const documents = [
						[first, "INV-2026-0001"],
						[second, "INV-2026-0002"],
					];
					const payload = btoa(JSON.stringify({ documents, events }));
					cy.exec(`node -e '${SQL.replace(/'/g, "'\\''")}' ${payload}`);
				});
			});
		});
	});

	beforeEach(() => {
		cy.login();
	});

	// One test per screen, so one failure keeps the others. The status menu closes on resize, which
	// a screenshot triggers: each filtered screen starts from a fresh visit.
	for (const variant of VARIANTS) {
		const shot = (name: string) => {
			cy.wait(1000);
			cy.screenshot(`pr-screens/${phase}-${variant.name}-${name}`, { capture: "viewport" });
		};
		const declarations = () => {
			visitVariant("/declarations", variant);
			cy.get('[data-cy="declarations-table"]', { timeout: 20000 });
			cy.wait(1500);
		};
		const filtered = (code: string, name: string) => {
			declarations();
			cy.openSelect('[data-cy="declarations-status-filter"]', `[data-cy="declarations-status-option-${code}"]`);
			cy.get(`[data-cy="declarations-status-option-${code}"]`).click();
			cy.get('[data-cy="declarations-status-filter"]').should("not.contain.text", "All statuses");
			shot(name);
		};
		const invoice = (id: string, name: string) => {
			visitVariant(`/documents/invoice/${id}`, variant);
			cy.get('[data-cy="document-conformity-timeline"]', { timeout: 20000 });
			cy.get('[data-cy="document-conformity-section"]').first().scrollIntoView({ offset: { top: -90, left: 0 } });
			shot(name);
		};

		it(`${variant.name}: declarations`, () => {
			declarations();
			shot("1-declarations");
		});
		it(`${variant.name}: blocked filter`, () => filtered("report:blocked", "2-filter-blocked"));
		if (phase === "after") {
			it(`${variant.name}: not required filter`, () => filtered("report:not-required", "2-filter-not-required"));
		}
		it(`${variant.name}: settled invoice`, () => invoice(settledId, "3-invoice-settled"));
		it(`${variant.name}: mixed invoice`, () => invoice(mixedId, "4-invoice-mixed"));
		it(`${variant.name}: list`, () => {
			visitVariant("/documents/invoice", variant);
			cy.get(`[data-cy="document-list-row-${mixedId}"]`, { timeout: 20000 });
			shot("5-list");
		});
	}
});
