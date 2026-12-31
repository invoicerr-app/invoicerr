export {}; // makes this spec a module, not a global script - see tsconfig.json
import { companyLawFor } from "../fixtures/company-law";

/**
 * Issue #527 - the Channels settings screen redesigned as design C ("legal channel, then operator"),
 * with design A's obligation banner on top. This spec is the SCREEN-LEVEL proof that:
 *
 *  1. the banner states this company's OWN country situation, sourced from
 *     `channel-policy/data/<cc>.json` via the backend (`channels.service.ts#legalChannels`), never
 *     recomputed in the frontend - a mandated country (FR), one mandated from 2027-01-01 (PL), and a country
 *     with NO channel mandate at all (DE) each get a truthful banner, never an empty screen;
 *  2. level 1 (legal channels) and level 2 (the operators implementing the selected one, from the
 *     operator catalogue, issue #526) render as two distinct levels, with a search field above level 2;
 *  3. a channel outside this company's own invoicing country stays visible, browsable, but not
 *     connectable, and explains itself without ever naming a foreign platform as an option;
 *  4. a previously-connected channel the current mandate now refuses shows the dedicated warning and
 *     its own disconnect action (state 4 of #527);
 *  5. declarations (`reportingObligations`, e.g. pt-at) render in their OWN section, never mixed with
 *     delivery channels;
 *  6. the connect side sheet is built ENTIRELY from `GET /api/documents/transports`'s own
 *     `credentialFields` (issue #526) - `PROVIDER_FIELDS` is gone, so this is the one proof that a
 *     provider's connect form still collects exactly the fields its own transport parser reads.
 *
 * `31-national-channels.cy.ts`/`32-channel-mandate.cy.ts` already cover the full connect → pick
 * transport → send → disconnect round trip through the new screen for PDP/KSeF/SdI/Chorus Pro - this
 * spec does not repeat that; it proves the states 31/32 never needed (outside-country, blocked,
 * declarations, search, banner tone) and the countries they never visit (DE, PT).
 */
const api = Cypress.env("apiUrl");

/** Switches the seeded company's own country - same helper (and reasoning) as
 *  `31-national-channels.cy.ts`'s own `setCompanyCountry`. */
function setCompanyCountry(country: string, countryCode: string, identifiers?: { scheme: string; value: string }[]) {
	return cy.request({
		method: "POST",
		url: `${api}/api/company/info`,
		body: {
			name: "Acme Corp",
			country,
			countryCode,
			companyLaw: companyLawFor(countryCode),
			...(identifiers ? { identifiers } : {}),
		},
	});
}

describe("Channels settings - legal channel, then operator (issue #527)", () => {
	before(() => {
		cy.resetAndSeed();
	});

	beforeEach(() => {
		cy.login();
	});

	it("FR (mandated): the banner states the obligation with its source, PDP is home and lawful, declarations render apart from delivery channels", () => {
		cy.visit("/settings/channels");

		// Owner review of #527, fix #1 - the country's OWN legal channel (PDP) is preselected and
		// open WITHOUT clicking anything, and listed/selected before the automatic B2G channel
		// (chorus-pro) - never the reverse.
		cy.get('[data-cy="channel-detail-pdp"]', { timeout: 15000 }).should("exist");
		cy.get('[data-cy="channel-nav-pdp"]').should("have.attr", "aria-selected", "true");
		cy.get('[data-cy="channel-nav-chorus-pro"]').should("have.attr", "aria-selected", "false");

		// Owner review of #527, fix #2 - the banner is ONE plain sentence in the UI language, normal
		// warning weight (never `variant="destructive"` - this is not an error the user caused), with
		// the full statute quote behind the source's help button, never dumped open.
		cy.get('[data-cy="channels-banner"]', { timeout: 15000 })
			.should("contain.text", "France")
			.and(
				"contain.text",
				"Since September 1, 2026, your invoices from France must go through Accredited platform (PA).",
			)
			.and("not.have.class", "text-destructive")
			.and("have.class", "bg-warning");
		cy.get('[data-cy="channels-banner-source-help-content"]').should("not.exist");
		cy.get('[data-cy="channels-banner-source-help-trigger"]').click();
		cy.get('[data-cy="channels-banner-source-help-content"]')
			.should("be.visible")
			.and("contain.text", "plateforme agréée");
		cy.get('[data-cy="channels-banner-source-help-trigger"]').click();

		cy.get('[data-cy="channel-nav-pdp"]').should("exist").click();
		cy.get('[data-cy="channel-nav-pdp-badge"]').should("contain.text", "Mandatory from 2026-09-01");
		cy.get('[data-cy="channel-detail-pdp"]').should("exist");

		// Level 2 - every "pdp" operator the catalogue carries (issue #526), read WITHOUT any extra
		// request (the same reference-data fetch backs every legal channel tab).
		cy.get('[data-cy="operator-superpdp-row"]', { timeout: 10000 }).should("exist");
		// Billit's French offering does not emit, so it is not offered as an accredited platform.
		cy.get('[data-cy="operator-billit-row"]').should("not.exist");
		cy.get('[data-cy="operator-iopole-row"]').should("exist");

		// Owner review of #527, fix #3 - a user-facing one-line `description`, never the catalogue's
		// internal `notes` (provenance trails, cross-references to source files - e.g. Iopole's own
		// "Async API: POST /v1/invoice..." lifecycle note must never reach this row).
		cy.get('[data-cy="operator-iopole-row"]')
			.should("contain.text", "A French accredited platform (PA) with a free, self-serve sandbox.")
			.and("not.contain.text", "Async API");

		// The search field above level 2 narrows the operator list, never the level-1 nav.
		cy.get('[data-cy="channel-detail-pdp-search"]').type("Iopole");
		cy.get('[data-cy="operator-iopole-row"]').should("exist");
		cy.get('[data-cy="operator-superpdp-row"]').should("not.exist");
		cy.get('[data-cy="channel-nav-sdi"]').should("exist"); // level 1 untouched by the search
		cy.get('[data-cy="channel-detail-pdp-search"]').clear();

		// A legal channel outside France (SdI, Italy's own mandate) stays visible, its own reason
		// written on the button, never a tooltip - and never a foreign platform offered instead.
		cy.get('[data-cy="channel-nav-sdi"]').click();
		cy.get('[data-cy="channel-nav-sdi-badge"]').should("contain.text", "Outside your invoicing country");
		cy.get('[data-cy="channel-detail-sdi-outside"]')
			.should("contain.text", "Italy")
			.and("contain.text", "domestic operations only");
		cy.get('[data-cy="operator-sdi-connect-button"]')
			.should("be.disabled")
			.and("contain.text", "Outside your invoicing country");

		// Owner review of #527, fix #4 - Peppol is a cross-border network, not another country's own
		// channel: it must read "not accepted domestically", NEVER "outside your invoicing country"
		// (that wording stays reserved for a channel - like SdI above - that genuinely belongs to a
		// specific other country).
		cy.get('[data-cy="channel-nav-peppol"]').click();
		cy.get('[data-cy="channel-nav-peppol-badge"]')
			.should("contain.text", "Not accepted domestically")
			.and("not.contain.text", "Outside your invoicing country");
		cy.get('[data-cy="channel-detail-peppol-not-accepted"]')
			.should("contain.text", "France")
			.and("contain.text", "cross-border network");
		cy.get('[data-cy="channel-detail-peppol-outside"]').should("not.exist");
		cy.get('[data-cy="operator-billit-connect-button"]')
			.should("be.disabled")
			.and("contain.text", "Not accepted domestically");

		// Declarations - pt-at is never seeded for a French company, but France's OWN reporting
		// obligations (pdp / fr-pa, countries/data/fr.json (section "reporting")) still render, apart from the
		// delivery-channel nav above (never inside `[data-cy^="channel-nav-"]`).
		cy.get('[data-cy="channels-declarations"]').should("exist");
		// One accredited platform, not two: the "pdp" transport's own declaring folds into "fr-pa".
		cy.get('[data-cy="declaration-pdp"]').should("not.exist");
		cy.get('[data-cy="declaration-fr-pa"]').should("have.length", 1);
		cy.get('[data-cy="declaration-fr-pa-moments"]')
			.should("contain.text", "When sent")
			.and("contain.text", "When paid");
		cy.get('[data-cy="declaration-fr-pa-by-transport"]').should(
			"contain.text",
			"Invoices it delivers are declared with the delivery itself.",
		);
	});

	it('connects an operator via the side sheet built entirely from `credentialFields` - PROVIDER_FIELDS is gone, the fields come from GET /api/documents/transports', () => {
		cy.intercept("GET", `${api}/api/documents/transports`).as("transports");
		cy.visit("/settings/channels");
		cy.wait("@transports", { timeout: 15000 });

		cy.get('[data-cy="channel-nav-pdp"]', { timeout: 15000 }).click();
		cy.get('[data-cy="operator-iopole-connect-button"]', { timeout: 10000 }).click();

		// Iopole's own three fields (`iopole-transport.ts#IOPOLE_CREDENTIAL_FIELDS`) - no baseUrl, a
		// field PDP's own sheet has and Iopole's does not: proof this sheet renders per-transport
		// fields, never one hard-coded shape reused for every provider.
		cy.get('[data-cy="channel-iopole-clientid-input"]', { timeout: 10000 }).should("exist");
		cy.get('[data-cy="channel-iopole-customerid-input"]').should("exist");
		cy.get('[data-cy="channel-iopole-baseurl-input"]').should("not.exist");

		cy.get('[data-cy="channel-iopole-clientid-input"]').type("iopole-e2e@example.com");
		cy.get('[data-cy="channel-iopole-customerid-input"]').type("00000000-0000-0000-0000-000000000000");
		cy.get('[data-cy="channel-iopole-clientsecret-input"]').type("e2e-fake-secret");
		cy.get('[data-cy="channel-iopole-connect-button"]').click();

		cy.get("[data-sonner-toast]", { timeout: 10000 }).should("contain.text", "Channel connected");
		cy.get('[data-cy="operator-iopole-status"]', { timeout: 10000 }).should("contain.text", "Connected");

		// "Edit" starts empty - the secret is never echoed back (channels.service.ts's own "GET never
		// leaks a secret" guarantee).
		cy.get('[data-cy="operator-iopole-menu"]').scrollIntoView().click({ force: true });
		cy.get('[data-cy="operator-iopole-edit-button"]').click({ force: true });
		cy.get('[data-cy="channel-iopole-clientid-input"]', { timeout: 10000 }).should("have.value", "");
		cy.get('[data-cy="channel-iopole-customerid-input"]').should("have.value", "");

		// Cleanup - never pollute a later test in this file.
		cy.request({ method: "DELETE", url: `${api}/api/company/channels/iopole` });
	});

	it("blocked state: a previously-connected A-Cube (sdi) no longer sends anything for a French company - a warning, and a working disconnect", () => {
		// Connected directly through the API - the exact shape a company could have reached BEFORE
		// this pass (or a support-assisted connection): the point under test is the WARNING and its
		// disconnect action, never how the row got there. The Channels screen itself, since issue
		// #527, never offers "Connect" for a not-lawful channel - see the FR test above.
		cy.request({
			method: "PUT",
			url: `${api}/api/company/channels/acube`,
			body: { environment: "TEST", config: { email: "acube-e2e@example.com", password: "e2e-fake" } },
		}).its("status").should("be.oneOf", [200, 201]);

		cy.visit("/settings/channels");
		cy.get('[data-cy="channel-nav-sdi"]', { timeout: 15000 }).click();
		cy.get('[data-cy="channel-nav-sdi-badge"]').should("contain.text", "No longer accepted");
		cy.get('[data-cy="channel-detail-sdi-blocked"]', { timeout: 10000 })
			.should("contain.text", "A-Cube")
			.and("contain.text", "cannot send your mandated invoices");

		cy.get('[data-cy="channel-detail-sdi-blocked-disconnect"]').click();
		cy.get("[data-sonner-toast]", { timeout: 10000 }).should("contain.text", "Channel disconnected");
		cy.get('[data-cy="channel-detail-sdi-blocked"]', { timeout: 10000 }).should("not.exist");
		cy.get('[data-cy="channel-nav-sdi-badge"]').should("contain.text", "Outside your invoicing country");

		cy.request({ url: `${api}/api/company/channels` })
			.its("body")
			.then((body: { configured: { providerId: string }[] }) => {
				expect(body.configured.find((c) => c.providerId === "acube"), "acube fully disconnected").to.be
					.undefined;
			});
	});

	it("FR with a connected Billit: a warning on the default tab, not only on Peppol", () => {
		cy.request({
			method: "PUT",
			url: `${api}/api/company/channels/billit`,
			body: {
				environment: "TEST",
				config: { baseUrl: "https://api.sandbox.billit.be/v1", apiKey: "e2e-fake", partyId: "1" },
			},
		}).its("status").should("be.oneOf", [200, 201]);

		cy.visit("/settings/channels");
		cy.get('[data-cy="channel-nav-pdp"]', { timeout: 15000 }).should("have.attr", "aria-selected", "true");
		cy.get('[data-cy="channel-detail-peppol-blocked"]', { timeout: 10000 })
			.should("contain.text", "Billit")
			.and("contain.text", "Accredited platform (PA)");
		cy.screenshot("pr-screens/billit-fr-after", { capture: "viewport" });

		cy.get('[data-cy="channel-detail-peppol-blocked-disconnect"]').click();
		cy.get('[data-cy="channel-detail-peppol-blocked"]', { timeout: 10000 }).should("not.exist");
	});

	it("DE (no channel mandate): the banner states the truth - no empty screen - and every legal channel reads outside the invoicing country", () => {
		setCompanyCountry("Germany", "DE");
		cy.visit("/settings/channels");

		cy.get('[data-cy="channels-banner"]', { timeout: 15000 })
			.should("contain.text", "Germany")
			.and("contain.text", "lawful");

		for (const id of ["pdp", "sdi", "ksef", "chorus-pro"]) {
			cy.get(`[data-cy="channel-nav-${id}-badge"]`).should("contain.text", "Outside your invoicing country");
		}

		// Owner review of #527, fix #4 - Peppol is a homeless, genuinely cross-border network: for a
		// country with NO domestic mandate of its own (Germany), it is lawful and gets no "outside"/
		// "not accepted" badge at all, unlike pdp/sdi/ksef/chorus-pro above (each another specific
		// country's own channel).
		cy.get('[data-cy="channel-nav-peppol-badge"]').should("not.exist");
		cy.get('[data-cy="channel-nav-peppol"]').click();
		cy.get('[data-cy="channel-detail-peppol-outside"]').should("not.exist");
		cy.get('[data-cy="channel-detail-peppol-not-accepted"]').should("not.exist");

		// Germany declares its intra-Community supplies to the BZSt (Zusammenfassende Meldung, issue
		// #777): the "reporting" section of countries/data/de.json renders exactly one declaration row,
		// discharged by the ELSTER CSV export, never as a delivery channel.
		cy.get('[data-cy="channels-declarations"]').should("exist");
		cy.get('[data-cy="declaration-elster-zm-csv-v3"]').should("have.length", 1).and("contain.text", "Declaration");
		cy.get('[data-cy="channel-nav-elster-zm-csv-v3"]').should("not.exist");
	});

	it("PL (mandated from 2027-01-01): the banner and nav both announce the mandate and its date", () => {
		setCompanyCountry("Poland", "PL", [{ scheme: "VAT", value: "PL5260001246" }]);
		cy.visit("/settings/channels");

		// The banner announces the mandate before its date and states it from that date on.
		const lead = new Date() < new Date("2027-01-01") ? "From" : "Since";
		cy.get('[data-cy="channels-banner"]', { timeout: 15000 })
			.should("contain.text", "Poland")
			.and("contain.text", `${lead} January 1, 2027`)
			.and("contain.text", "must go through");
		cy.get('[data-cy="channel-nav-ksef"]').click();
		cy.get('[data-cy="channel-nav-ksef-badge"]')
			.should("contain.text", "Mandatory from 2027-01-01");
		cy.get('[data-cy="operator-ksef-connect-button"]').should("not.be.disabled");
	});

	it("IT (mandated since 2019): SdI is home and lawful, KSeF is not", () => {
		setCompanyCountry("Italy", "IT", [
			{ scheme: "VAT", value: "IT01234567897" },
			{ scheme: "LEGAL_ID", value: "11223344554" },
		]);
		cy.visit("/settings/channels");

		cy.get('[data-cy="channels-banner"]', { timeout: 15000 })
			.should("contain.text", "Italy")
			.and(
				"contain.text",
				"Since January 1, 2019, your invoices from Italy must go through Sistema di Interscambio (SdI).",
			);
		cy.get('[data-cy="channel-nav-sdi"]').click();
		cy.get('[data-cy="channel-nav-sdi-badge"]').should("contain.text", "Mandatory from 2019-01-01");
		cy.get('[data-cy="operator-sdi-connect-button"]').should("not.be.disabled");
		cy.get('[data-cy="channel-nav-ksef-badge"]').should("contain.text", "Outside your invoicing country");
	});

	it("PT (declaration, never a channel): no legal channel is home, and pt-at renders only in the Declarations section", () => {
		setCompanyCountry("Portugal", "PT", [{ scheme: "VAT", value: "PT501964843" }]);
		cy.visit("/settings/channels");

		cy.get('[data-cy="channels-banner"]', { timeout: 15000 }).should("contain.text", "Portugal");
		for (const id of ["pdp", "sdi", "ksef", "chorus-pro"]) {
			cy.get(`[data-cy="channel-nav-${id}-badge"]`).should("contain.text", "Outside your invoicing country");
		}
		cy.get('[data-cy="channel-nav-pt-at"]').should("not.exist"); // never a level-1 legal channel

		cy.get('[data-cy="channels-declarations"]').should("exist");
		cy.get('[data-cy="declaration-pt-at"]').should("exist").and("contain.text", "Declaration");
	});
});
