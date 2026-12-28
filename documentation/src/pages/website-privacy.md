---
title: Website privacy
description: What invoicerr.app and docs.invoicerr.app record about a visit.
---

# Website privacy

This page covers our two public websites, **invoicerr.app** and **docs.invoicerr.app**. It does not
cover the application (hosted or self-hosted), which audience measurement never touches. The hosted
offering has its own [Privacy Policy](/docs/legal/privacy-policy).

The controller is the one named in Section 1 of that Privacy Policy. Contact:
**contact@invoicerr.app**.

## Audience measurement

Audience measurement is switched on separately for each website. Where it is switched on, we use
[Umami](https://umami.is), an open-source tool that we host ourselves in France, at
`stats.invoicerr.app`, to know which pages are read. A website where it is off loads no tracker. The
rest of this section applies only where it is on.

- It sets **no cookie** and writes nothing to your browser's storage.
- For each page view it records the page address and title (without query string or fragment), the
  referring page, your browser, operating system, device type, screen size and language, and an
  approximate location (country, region, city).
- Your IP address is **not written to the database**. It is used in memory to derive the location and,
  with your browser's user agent and a salt that changes every month, a hash that tells visits apart.
- We use the results only as statistics about our own websites. We do not sell them, share them for
  advertising, or follow you across other sites. The measurement tool does not call its publisher.
- Nothing is recorded if your browser sends **Do Not Track**. A content blocker that blocks
  `stats.invoicerr.app` works too.

The legal basis is our legitimate interest in knowing how our websites are used (GDPR Article
6(1)(f)). We keep these statistics for **25 months**: a task that runs every day deletes anything
older. You can ask for access or erasure, or object, at the address above, and you can complain to the
[CNIL](https://www.cnil.fr).

## Who else sees the request

- **GitHub, Inc.** serves both websites (GitHub Pages) and receives your IP address and request
  headers in doing so.
- **Cloudflare, Inc.** carries the requests to `stats.invoicerr.app` to our server, and therefore sees
  your IP address.

Both are US companies. Your browser also asks `api.github.com` for the GitHub star count shown on
invoicerr.app.
