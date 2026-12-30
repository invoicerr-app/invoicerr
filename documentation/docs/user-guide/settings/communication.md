---
sidebar_position: 2
---

# Email & Webhooks

## Email Templates

Customise the email body sent to clients when you send quotes for signature or invoices by email. Supports placeholders for dynamic content.

:::info[Mail provider]
The email server is not set on this page. By default a company sends through the instance mail server, configured with environment variables. An owner or admin can give the company its own SMTP server or Resend account, and a Reply-To address, in **Settings → Mail**. **Revert to instance server** removes the company server and goes back to the default. See [Docker Installation](../docker-installation.md#email-delivery).
:::

:::info[Language]
A template you customise here is always sent exactly as written, in whatever language you wrote it — it is not translated per recipient. See [Document Language](../document-language.md) for the automatic translation that applies to the built-in default template.
:::

## Webhooks

Configure webhook endpoints to receive real-time events (e.g. `DOCUMENT_SIGNED`, `DOCUMENT_SETTLED` — one generic event family shared by every document type, not a `quote.*`/`invoice.*` pair per type). See the [Webhooks developer guide](../../developer-guide/webhooks.md) for event types and payloads.

A webhook needs a URL and at least one event: without an event it would never be called. The URL must be a public `http` or `https` address, so `localhost` and private network addresses are refused.

**Edit** opens a dialog where you can change the URL, the type and the events. A webhook saved earlier with no event stays in the list with a note that it is never called; edit it and pick an event to start receiving calls.
