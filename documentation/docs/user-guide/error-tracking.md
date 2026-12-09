---
sidebar_position: 0.75
---

# Error tracking

Invoicerr can report unexpected errors to any Sentry-compatible server, such as a self-hosted
[GlitchTip](https://glitchtip.com/) or Sentry. It is off by default: nothing is sent anywhere until
you set a DSN, and even then nothing is sent about a user until that user explicitly agrees.

| Variable | Description |
| --- | --- |
| `SENTRY_DSN` | Optional. The backend project's DSN. The API reports errors that end in a 5xx response on a request made by a signed-in user who agreed to error reports. Nothing else is reported: no crash, no startup failure, no queue worker error. |
| `SENTRY_FRONTEND_DSN` | Optional. The browser project's DSN. It is never published in `/config.json` or in the bundle: the API hands it only to a signed-in user who agreed to error reports. Its origin is added to the page's `connect-src` Content Security Policy at container start. |
| `SENTRY_ENVIRONMENT` | Optional. The environment name shown on each event (`production`, `staging`...). Defaults to `NODE_ENV` for the backend and `production` for the browser. |

The release shown on each event is the image's version.

## Consent

Nothing is reported about anyone who has not explicitly said yes. Setting a DSN only makes the
question available; no operator setting replaces a user's own answer.

- **Server errors** are reported only when they are raised while handling a request made by a
  signed-in user whose consent is current. The API reads that user's latest answer on every failure,
  so a withdrawal applies from the next failed request.
- **Errors with nobody behind them are never reported**: process crashes, startup failures, queue
  worker jobs, webhooks and anonymous requests. Reporting those under a separate agreement of the
  instance administrator would be a new decision, not something Invoicerr does today.
- Nothing is ever reported from the pages that serve people outside the account or not signed in
  yet (the client portal, public signature and document links, sign-in, and the legal pages), even
  for a user who agreed.
- **Browser errors** follow the same answer, and the error-reporting code only starts in the
  browser after it.

How a user answers:

- After signing in, a banner asks the question, with **Allow** and **Don't allow** side by side, the
  same size and style. Nothing is loaded before sign-in, and the error-reporting code is not even
  downloaded before a "yes".
- The answer can be changed at any time in **Account > Preferences > Error reports**. Withdrawing
  stops reporting in that browser at once, and on the server from the next failed request.
- Every answer is stored as a new row, never overwritten, in the `error_tracking_consent` table:
  user, decision (`granted`, `refused` or `withdrawn`), date, version of the text shown, and where it
  was given (`banner` or `settings`). A withdrawal is the `decidedAt` of its `withdrawn` row. No IP
  address or browser detail is stored with it.
- An answer, "yes" or "no", is asked again after six months, and whenever the text changes.
- The browser never reports from the portal, signature, sign-in or legal pages, even if the user
  agreed.

The banner and the setting appear when `SENTRY_DSN` or `SENTRY_FRONTEND_DSN` is set. A user who
answered before the question covered server errors (text version `2026-11-21`) is asked again.

## What is sent, and what never is

Only errors are reported: no performance tracing, no session replay, no breadcrumbs, no unhandled
promise rejections. Before an event leaves the API or the browser, Invoicerr removes:

- the user, including any IP address and the `{{auto}}` marker that asks the server to infer one;
- request bodies, cookies, headers, and URL query strings and fragments; on the server the request
  URL goes entirely (only the method and the route template, such as `/api/clients/:id`, remain);
- access tokens in the path of a URL (client portal and signature links);
- the text of every error and the event message: it can quote a client's name, an address, an
  invoice line or an amount, which no pattern can recognise. An error keeps only its type, its code
  when it has one, and its stack trace: `InternalServerErrorException 500` for an HTTP exception,
  `Error COMPANY_BLOCKED` for a business error or a server reply carrying a code, `Error 500` for a
  server reply without one, `PrismaClientKnownRequestError P2002` for a database error, and the
  bare type otherwise;
- emails, IBANs, phone numbers, SIREN/SIRET numbers, IP addresses, tokens and other secrets from
  extra data, with the same rules as the application logs (`backend/src/logger/redaction-rules.ts`,
  shared by the server and the browser);
- every context except the runtime, OS, browser and trace ids.

:::info[The sender's IP address]
Invoicerr never puts an IP address in an event, but every report is an HTTP request: the tracker sees
the address it comes from (the user's browser for browser reports, your server for server reports)
in its own network and access logs, as any web server does. Turn off IP storage on the tracker's
browser project where it offers the setting, and keep its access logs as short as you can.
:::

Tags sent with each event:

| Tag | Where | Value |
| --- | --- | --- |
| `role` | Server | `api` |
| `route` | Server | The route template of the failed request, such as `/api/clients/:id` |

The `release` and `environment` fields are also set on every event. The browser sends no tags.

## Setting up the tracker

Use **two projects**, one per DSN, so backend and browser errors stay apart and the browser key
(which a consenting user's browser can read) gives access to nothing else. For the browser project:

- **Allowed origins.** Restrict the project to your instance's origin (`https://invoicerr.example.com`)
  where your server supports it (in Sentry: *Project Settings > Security Headers > Allowed Domains*),
  so the key cannot be used from another site.
- **Rate limit.** Set a rate limit on the browser key (in Sentry: *Client Keys > Configure > Rate
  Limiting*), or an event quota in GlitchTip, so a misbehaving page or a copied key cannot flood the
  project.

**IP addresses.** No event carries one, but the tracker sees the connection it receives events on.
Either turn off IP address storage in the tracker (in Sentry: *Project Settings > Security & Privacy
> Prevent Storing of IP Addresses*; in GlitchTip, check your version's organization settings for IP
address scrubbing), or put a proxy in front of the tracker, a *tunnel*, that removes
`X-Forwarded-For`, `X-Real-IP`, `Forwarded` and `CF-Connecting-IP` before they reach it and does not
log the client address. Do one of the two on a hosted instance.

## Docker

Add the variables to the `invoicerr` service in `docker-compose.yml`:

```yaml
environment:
  SENTRY_DSN: https://<key>@errors.example.com/1
  SENTRY_FRONTEND_DSN: https://<key>@errors.example.com/2
  SENTRY_ENVIRONMENT: production
```

With `docker-compose.scale.yml`, set `SENTRY_DSN` on the worker service too.

## Kubernetes

Pass the same variables through the chart's `app.extraEnv`:

```yaml
app:
  extraEnv:
    - name: SENTRY_DSN
      value: https://<key>@errors.example.com/1
    - name: SENTRY_FRONTEND_DSN
      value: https://<key>@errors.example.com/2
    - name: SENTRY_ENVIRONMENT
      value: production
```
