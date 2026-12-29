---
sidebar_position: 16.5
---

# Content Security Policy

Which layer sends the Content-Security-Policy, what it allows, and how to tell whether a script the
browser refuses comes from Invoicerr.

## Who sets the header

| Layer | What it does |
| --- | --- |
| `nginx.conf` (this repository) | Sends `Content-Security-Policy` on every response, `always`, from the `server` block. Each directive is explained in a comment above the line. |
| `entrypoint.sh` (this repository) | Writes `/config.json` at container start. With `SENTRY_FRONTEND_DSN` set, it appends that error tracker's origin to `connect-src`. It adds nothing to `script-src`. |
| `server-image` | The nginx base image the container runs on. It serves the files with the header above. On the public demo (checked 2026-12-06), the HTML it serves has no inline script. |
| Frontend build (`frontend/`) | `index.html` has a single external module script (`/assets/index-<hash>.js`). The service worker is registered from the bundle (`injectRegister: null` in `vite.config.ts`), not from an injected tag. |

`script-src` is `'self'`, with no `'unsafe-inline'` and no `'unsafe-eval'`. The app needs neither.

`font-src` is `'self' data:`. The branding preview on **Settings** is an iframe filled through
`srcdoc`, so it inherits the page's policy, and the backend embeds the document font in that HTML as a
`data:` URL.

Zod, used by the forms, compiles object schemas with `new Function` when it can, and probes for it
first. The browser reports that probe as a violation (`blockedURI` is `eval`) even though Zod catches
the error. `frontend/src/lib/zod-messages.ts` turns this off with `z.config({ jitless: true })`: keep it,
and keep that module imported before any schema is built.

:::info[An inline script refused on a page]
The app ships no inline script, no inline event handler (`onclick="..."`) and no `javascript:` link.
If the console still shows `Refused to execute inline script because it violates the following
Content Security Policy directive: "script-src 'self'"`, the script comes from outside the app:

- A browser extension (password manager, dark mode, translation, ad blocker) that injects a script
  into the page. The console can report it against the page rather than the extension. Open the same page
  in a private window with extensions off: the error goes away.
- A proxy or CDN in front of the instance that rewrites the HTML (analytics or email-obfuscation
  snippets, for example). Compare the HTML the browser gets with the one the container serves (see
  below).

Never add `'unsafe-inline'` to `script-src` to silence it.
:::

## Checking an instance

1. The header is there and unchanged:

   ```bash
   curl -sI https://<instance>/settings | grep -i content-security-policy
   ```

   Expected: `script-src 'self';` with no `'unsafe-inline'`.

2. The HTML has no inline script. The only `<script>` must carry `src="/assets/...`:

   ```bash
   curl -s https://<instance>/settings | grep -o '<script[^>]*>'
   ```

3. In the browser, run this in the DevTools console of a signed-in page, then move through the
   settings tabs. It lists every refused script with its source:

   ```js
   document.addEventListener("securitypolicyviolation", (e) =>
     console.log(e.violatedDirective, e.blockedURI, e.sourceFile, e.lineNumber),
   )
   ```

   `blockedURI` is `inline` for an inline script. A `sourceFile` starting with `chrome-extension://`
   or `moz-extension://` names the extension.

## The automated check

Two checks run in CI.

`csp-audit.yml` builds the production image (`server-image` plus `nginx.conf`), signs in and loads
every settings tab in Chrome, desktop and phone, light and dark. The script,
`.github/csp/audit.cjs`, listens for `securitypolicyviolation` from before the first script of each
document and reads the console; any report fails the job, with the tab, the directive and the source
in the log. It also injects one inline script per variant and fails if that one is not refused, so a
listener that stopped working cannot pass as a clean page. It runs on pull requests that touch
`frontend/`, the Dockerfile, `entrypoint.sh` or `nginx.conf`, and by hand (`workflow_dispatch`). It
does not cover what only an operator's setup adds: a browser extension, a rewriting proxy, or the
`SENTRY_FRONTEND_DSN` origin. When a tab reloads itself because a script did not load, the script
raises a `::warning::` and prints the script requests. That warning does not fail the job.

`e2e/cypress/e2e/130-settings-no-inline-script.cy.ts` opens every settings tab the test user can
reach and fails if the page holds an inline `<script>`, an inline event handler attribute or a
`javascript:`, `vbscript:` or `data:` link. The e2e stack runs the Vite dev server, which sends no CSP (and Cypress removes
one anyway), so the spec checks the page itself rather than waiting for a refusal. The React Fast
Refresh preamble, the one inline script the dev server adds, is skipped: a production build has none.
The same spec records calls to `new Function("")` while the company form loads, and fails on any.
