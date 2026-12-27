---
sidebar_position: 2
---

# Email & Webhooks

## Email Templates

Customise the email body sent to clients when you send quotes for signature or invoices by email. Supports placeholders for dynamic content.

:::info[Mail provider]
Email delivery itself (SMTP or Resend) is configured at the instance level via environment variables, not from this page. See [Docker Installation](../docker-installation.md#email-delivery).
:::

:::info[Language]
A template you customise here is always sent exactly as written, in whatever language you wrote it — it is not translated per recipient. See [Document Language](../document-language.md) for the automatic translation that applies to the built-in default template.
:::

## Webhooks

Configure webhook endpoints to receive real-time events (e.g. `DOCUMENT_SIGNED`, `DOCUMENT_SETTLED` — one generic event family shared by every document type, not a `quote.*`/`invoice.*` pair per type). See the [Webhooks developer guide](../../developer-guide/webhooks.md) for event types and payloads.

A webhook needs a URL and at least one event: without an event it would never be called. The URL must be a public `http` or `https` address, so `localhost` and private network addresses are refused.

**Edit** opens a dialog where you can change the URL, the type and the events. A webhook saved earlier with no event stays in the list with a note that it is never called; edit it and pick an event to start receiving calls.
