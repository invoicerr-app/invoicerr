---
title: "Security updates"
description: "The security banner of a self-hosted Invoicerr instance: who sees it, how to update, and what it cannot detect."
sidebar_position: 0.8
---

# Security updates

When the version you run is covered by a
[security advisory](https://github.com/invoicerr-app/invoicerr/security/advisories), Invoicerr shows a
banner with the severity, the release that fixes it and a link to the advisory.

- High and critical advisories stay on screen until the instance is updated.
- Low and medium advisories can be dismissed, per browser. The banner comes back when a new advisory
  covers your version.
- Nothing is shown when no advisory covers your version. That is not a guarantee that it is safe.

## Who sees it

Only whoever manages the instance. Other users see nothing, in the app or through the API.

- With [`INSTANCE_OPERATOR_EMAILS`](./docker-installation.md#instance-operators) set, the accounts listed
  there. Their e-mail
  address has to be verified.
- Without it, the first account created on the instance, as long as it is still the Owner of a
  company. If that account is deleted, nobody sees the banner: set `INSTANCE_OPERATOR_EMAILS`. On an
  instance that was upgraded to this feature, the oldest account existing at the upgrade counts as the
  first one.

:::warning
`INSTANCE_OPERATOR_EMAILS` does more than show this banner: the accounts listed there can also
[reset the whole instance](./docker-installation.md#instance-operators), which deletes every company,
user and document on a self-hosted instance. List only people you trust with that.
:::

## How to update

Read the release notes of the version the banner names, and back up your database first.

- [Docker Compose](./docker-installation.md#updating): set the image tag to that release, then run
  `docker compose pull && docker compose up -d`.
- [Kubernetes](./kubernetes.md#updating): set `image.tag` to that release, then run `helm upgrade`.

## How the check works

The backend reads the public advisories of the Invoicerr repository from `api.github.com`, at most
once every 6 hours, and only when someone who manages the instance opens the app. Nothing about your
instance is sent. Set `DISABLE_UPDATE_CHECK=true` to turn it off, together with the update notice.

## What it cannot do

- Versions released before this banner do not have it. Update them once to get it.
- An instance with no Internet access shows nothing. Watch the advisories page or the repository's
  releases instead.
- A build that is not a release (a branch or development image, a source checkout) shows nothing.
