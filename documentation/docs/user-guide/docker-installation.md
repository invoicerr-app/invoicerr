---
title: "Self-host Invoicerr with Docker Compose"
description: "Install Invoicerr on your own server with Docker Compose: prebuilt image for amd64 and arm64, quick start, environment variables and updates."
sidebar_label: "Docker Installation (Recommended)"
sidebar_position: 0.5
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Self-host Invoicerr with Docker Compose

The fastest way to run Invoicerr is using Docker Compose. A prebuilt image is available at [ghcr.io/invoicerr-app/invoicerr](https://ghcr.io/invoicerr-app/invoicerr).

## Supported architectures

- `linux/amd64` (x86_64)
- `linux/arm64/v8` (ARMv8)

:::warning[32-bit ARM is no longer supported]
`linux/arm/v7` was dropped from the image's multi-arch manifest. Node.js stopped publishing
`linux-armv7l` binaries starting with Node 24, and both this image and its base image
(`server-image`) run Node 26 today. If you were running Invoicerr on a 32-bit ARM board (Raspberry Pi
2/3/Zero on the 32-bit OS), install a 64-bit OS on the same board and pull the image again: any
board capable of 64-bit Debian (Pi 3 and newer) runs the `linux/arm64/v8` image unchanged.
:::

## Image tags

Every image is tagged with a CalVer release: `AA.M.N`, where `AA` is the two-digit year, `M` the
month without a leading zero, and `N` a counter that restarts at zero every month. The first
stable release is `26.11.0`; a pre-release of it is `26.11.0-beta.1` or `26.11.0-rc.1`.

Three moving tags exist, one per channel:

| Tag | Follows | GitHub release |
| --- | --- | --- |
| `latest` | the newest stable release | yes |
| `beta` | the newest tagged beta/rc | yes, as a pre-release |
| `nightly` | every commit merged into `dev` | no |

A pre-release is never published as `latest`: to run one, write its exact tag in `image:`, such as
`ghcr.io/invoicerr-app/invoicerr:26.11.0-beta.1`. The
[releases page](https://github.com/invoicerr-app/invoicerr/releases) lists every tag, pre-releases
included. Only the newest release is supported, and migrations are cumulative, so an instance can
skip versions when upgrading: pull the new image and restart.

## Quick start

:::danger[The latest tag still points at 1.x for now]
Until the first CalVer stable release (`26.12.0`) is published, `:latest` is still `v1.4.5c`, and so
is the release GitHub marks as "Latest". The 1.x line has three published security advisories that
are not patched there and never will be, listed in the project's
[security policy](https://github.com/invoicerr-app/invoicerr/blob/dev/SECURITY.md#known-unpatched-issues-on-the-current-release-line).
The compose file below also expects the v2 line. Until then, replace `:latest` with the newest v2
tag from the [releases page](https://github.com/invoicerr-app/invoicerr/releases).
:::

1. Create a `.env` file next to where `docker-compose.yml` will live, holding the two secrets the
   compose file below reads:

   ```bash title=".env"
   POSTGRES_PASSWORD=<output of: openssl rand -hex 24>
   BETTER_AUTH_SECRET=<output of: openssl rand -hex 32>
   ```

2. Create a `docker-compose.yml` file with the following content, then adjust the environment variables to your setup:

   ```yaml title="docker-compose.yml"
   services:
     invoicerr:
       image: ghcr.io/invoicerr-app/invoicerr:latest
       ports:
         - "80:80"
       volumes:
         - documents_data:/data
       environment:
         - DATABASE_URL=postgresql://invoicerr:${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in a .env file next to this one}@invoicerr_db:5432/invoicerr_db
         - APP_URL=https://invoicerr.example.com
         - CORS_ORIGINS=http://localhost:5173,https://invoicerr.example.com

         # Redis — required (BullMQ queues the document-send jobs). No password on a
         # single-host Docker network by default; set REDIS_PASSWORD on both services to add one.
         - REDIS_HOST=redis
         - REDIS_PORT=6379

         # Email delivery - see "Email delivery" below for the Resend alternative (Brevo's own SMTP
         # relay also works with the SMTP settings below)
         - SMTP_HOST=smtp-relay.example.com
         - SMTP_USER=username@example.com
         - SMTP_FROM=user-from@example.com
         - SMTP_PASSWORD=your_smtp_password
         - SMTP_PORT=587
         - SMTP_SECURE=false

         - BETTER_AUTH_SECRET=${BETTER_AUTH_SECRET:?set BETTER_AUTH_SECRET in a .env file next to this one}

         # Generated PDFs, the legal archive, received invoices and logos: kept on the volume above.
         - DOCUMENTS_ARCHIVE_DIR=/data/documents-archive
         - DOCUMENTS_INBOUND_DIR=/data/documents-inbound
       depends_on:
         - invoicerr_db
         - redis

     invoicerr_db:
       image: postgres:15
       environment:
         POSTGRES_USER: invoicerr
         # Postgres applies this only on first init of an empty volume.
         POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in a .env file next to this one}
         POSTGRES_DB: invoicerr_db
       volumes:
         - db_data:/var/lib/postgresql/data

     # Database dump on a schedule, kept in the db_backups volume: see the Backups page.
     invoicerr_db_backup:
       image: postgres:15
       environment:
         PGHOST: invoicerr_db
         PGUSER: invoicerr
         PGDATABASE: invoicerr_db
         PGPASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in a .env file next to this one}
         DB_BACKUP_INTERVAL_SECONDS: ${DB_BACKUP_INTERVAL_SECONDS:-86400}
         DB_BACKUP_KEEP_DAYS: ${DB_BACKUP_KEEP_DAYS:-14}
       entrypoint: ["/bin/sh", "-c"]
       command:
         - |
           until pg_isready -q; do sleep 5; done
           while true; do
             file="/backups/invoicerr_db-$$(date -u +%Y%m%dT%H%M%SZ).dump"
             if pg_dump --format=custom --file="$$file.partial"; then
               mv "$$file.partial" "$$file"
               echo "Database backup written: $$file"
             else
               rm -f "$$file.partial"
               echo "Database backup FAILED" >&2
             fi
             find /backups -name 'invoicerr_db-*.dump' -mtime +"$$DB_BACKUP_KEEP_DAYS" -delete
             sleep "$$DB_BACKUP_INTERVAL_SECONDS"
           done
       volumes:
         - db_backups:/backups
       depends_on:
         - invoicerr_db
       restart: unless-stopped

     redis:
       image: bitnami/redis:latest
       environment:
         ALLOW_EMPTY_PASSWORD: "yes"
       volumes:
         - redis_data:/bitnami

   volumes:
     db_data:
       driver: local
     db_backups:
       driver: local
     redis_data:
       driver: local
     documents_data:
       driver: local
   ```

   The app will not boot at all without a reachable Redis — it is not optional, and there is no
   degraded fallback if it is missing.

   An external Redis or Valkey in cluster mode (some managed services run one even with a single
   node) needs `BULLMQ_PREFIX={bull-invoicerr}` on the `invoicerr` service, or boot fails with
   `CROSSSLOT Keys in request don't hash to the same slot`. The braces are a hash tag that keeps
   every key of a queue on one slot. Only a single-node cluster is supported, and the variable is
   best set before the first boot: jobs waiting under the default `bull` prefix are not moved. See
   [Redis or Valkey in cluster mode](./kubernetes.md#4-redis) for the details.

   The `invoicerr_db_backup` service dumps the database once a day and keeps two weeks of dumps.
   See [Database backups with Docker Compose](./backups.md#database-backups-with-docker-compose) to
   change that, copy the dumps off the host and restore one.

   :::warning[No quotes in list-style values]
   In the `- KEY=value` form used above, Docker Compose keeps quotes as part of the value:
   `- SMTP_USER="me@example.com"` sets the user to `"me@example.com"`, quotes included, and the SMTP
   server refuses it. Write the value bare, even when it contains spaces. Quotes are only stripped in
   the `KEY: "value"` map form and in a `.env` file.
   :::

3. Run the app:

   ```bash
   docker compose up -d
   ```

4. Open your browser at the address set in `APP_URL`. To try it on your own machine first, set
   `APP_URL=http://localhost` and open `http://localhost`; see [HTTP on a LAN or HTTPS behind a
   reverse proxy](#http-on-a-lan-or-https-behind-a-reverse-proxy) for anything else.

:::tip
The repository's [`docker-compose.yml`](https://github.com/invoicerr-app/invoicerr/blob/main/docker-compose.yml) also includes an OIDC example (placeholder values, live rather than commented out — set `OIDC_CLIENT_ID` to actually register the provider, or remove the whole block if you don't want single sign-on).
:::

## Updating

A banner tells you when your version has a known vulnerability, see [security updates](./security-updates.md).

`docker compose pull && docker compose up -d` picks up a new image and re-applies pending database
migrations automatically on the container's next boot — same as any other restart.

Stopping the container (an update, `docker compose down`, `docker stop`) is graceful: nginx stops
accepting connections and finishes the requests already in progress, for up to 20 seconds, then the
backend closes its queues and database connections, for up to 10 seconds (`BACKEND_STOP_TIMEOUT`).
A background job still running after 7 seconds (`SHUTDOWN_HOOK_TIMEOUT_MS`) is left to the queue,
which runs it again once the next backend or worker is up.
The example `docker-compose.yml` sets `stop_grace_period: 40s` for that. Keep it if you write your
own compose file, and pass `-t 40` to a plain `docker stop`: Docker's default of 10 seconds kills the container before a long request (a PDF
render, an export) can finish.

:::warning[Upgrading from a version with no POSTGRES_PASSWORD]
Versions before this change hardcoded the database password to `invoicerr`. Postgres only applies
`POSTGRES_PASSWORD` the first time it initialises its volume, so an existing deployment's database
still has the old password regardless of what you now set. Pick one:

- Set `POSTGRES_PASSWORD=invoicerr` in your `.env` to match what the database already has, and move
  on. You can change it later with the option below.
- Pick a new password, connect to the running database (`docker compose exec invoicerr_db psql -U
  invoicerr`) and run `ALTER USER invoicerr PASSWORD 'your-new-password';`, then set that same value
  as `POSTGRES_PASSWORD` in your `.env` before the next `docker compose up -d`.

Setting a `POSTGRES_PASSWORD` that does not match what is actually inside the database makes the app
fail to connect; it does not reset anything inside Postgres by itself.
:::

:::warning[Upgrading to an image that runs as non-root]
The image runs as the unprivileged user `invoicerr` (uid/gid `10001`), no longer as root. A volume
created by an older image is still owned by root, and the container stops at boot with an error that
names the directory it cannot write. Hand the volume to that user once, then start again:

```bash
docker compose down
docker run --rm -u 0 -v <project>_documents_data:/data ghcr.io/invoicerr-app/invoicerr:latest \
  chown -R 10001:10001 /data
docker compose up -d
```

(`docker volume ls` shows the volume's real name.) A bind mount needs the same `chown` on the host
directory. If you cannot change ownership right away, `user: "0:0"` under the `invoicerr` service runs
the container as root, exactly like the older images, until you can. A volume created by the new
image is owned by `10001` from the start and needs nothing.
:::

One thing that is **not** automatic: if a release actually **drops a country** from one of the
document-action policy / identifier-requirements / B2G-routing catalogs, removing that country's
database rows is a deliberate, separate step — every automatic boot path only ever adds/updates
rows, on purpose (so a rolling multi-container setup, or simply restarting on a half-pulled image,
can never delete a country a newer container already seeded). Run this once, after the new
container is up, whenever a release note says a country was removed:

```bash
docker compose exec invoicerr sh -c "cd /usr/share/nginx/backend && npm run catalogs:release"
```

(swap `invoicerr` for your own service name if you renamed it in `docker-compose.yml`). It is
idempotent — safe to run on every update regardless of whether that particular release actually
removed a country.

## Environment variables

These are set under the `invoicerr` service's `environment` key.

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string, built from `POSTGRES_PASSWORD` below, e.g. `postgresql://invoicerr:${POSTGRES_PASSWORD}@invoicerr_db:5432/invoicerr_db` |
| `POSTGRES_PASSWORD` | Required. The `invoicerr_db` service's own password, generated with e.g. `openssl rand -hex 24`. Postgres sets it only once, the first time the database volume is initialised; see the upgrade warning below before changing it on an existing deployment. |
| `APP_URL` | The address users open in their browser, scheme and port included (e.g. `https://invoicerr.example.com` or `http://nas.local:8181`). Used for email links, as better-auth's own base URL, and to decide whether session cookies are `Secure`. Sign-in is refused from any other address unless it is listed in `CORS_ORIGINS`. |
| `CORS_ORIGINS` | Optional. Comma-separated extra addresses users may open the app from besides `APP_URL` (e.g. `http://192.168.1.20:8181` when `APP_URL` uses a host name). |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | Required — the app refuses to boot without a reachable Redis (BullMQ queues every document-send job). Defaults to `localhost:6379`, no password, if unset; `REDIS_URL` (e.g. `redis://:pass@redis:6379`) is accepted instead and wins when both are set. |
| `BETTER_AUTH_SECRET` | Required. Signs every session; generate it with `openssl rand -hex 32`. The app refuses to boot when it is unset (and `JWT_SECRET` too) or still set to a placeholder such as `your_better_auth_secret`. |
| `JWT_SECRET` | A **legacy fallback only** — better-auth reads `BETTER_AUTH_SECRET \|\| JWT_SECRET`. Set `BETTER_AUTH_SECRET` instead for anything new; this one exists so an older deployment that only ever set `JWT_SECRET` keeps working unchanged. |
| `DOCUMENTS_ARCHIVE_DIR` | Where generated PDFs and the legal document archive are written. Point it inside a volume (`/data/documents-archive` in the example): left unset, files go to the container's own filesystem and are lost when the container is recreated, for example on every update. |
| `ARCHIVE_STORAGE` | Optional, unset (`local`) by default. Set to `s3` to write new legal document archives to an S3-compatible bucket instead of `DOCUMENTS_ARCHIVE_DIR`. With `docker-compose.scale.yml`, the API (`invoicerr`) and `worker` services must share the same `ARCHIVE_STORAGE` and `ARCHIVE_S3_*` values. Switching storage does not move archives already written: each archive records its own `file://` or `s3://` URI, so previously archived documents stay readable under their original backend. |
| `ARCHIVE_S3_BUCKET` / `ARCHIVE_S3_REGION` / `ARCHIVE_S3_ACCESS_KEY_ID` / `ARCHIVE_S3_SECRET_ACCESS_KEY` | Required when `ARCHIVE_STORAGE=s3` (or when reading existing `s3://` archives): target bucket name, region (e.g. `gra` or `eu-west-3`), and credentials. Missing any of these makes the backend refuse the write with an error instead of falling back to local disk. Must match between the API and `worker` containers. |
| `ARCHIVE_S3_ENDPOINT` / `ARCHIVE_S3_FORCE_PATH_STYLE` | Optional with `ARCHIVE_STORAGE=s3`. Omit `ARCHIVE_S3_ENDPOINT` for AWS S3, or set it for S3-compatible providers (e.g. `https://s3.gra.io.cloud.ovh.net`). Set `ARCHIVE_S3_FORCE_PATH_STYLE` to `1` or `true` for providers such as MinIO that require path-style addressing. Must match between the API and `worker` containers. |
| `DOCUMENTS_INBOUND_DIR` | Where received invoices, expense attachments and company logos are stored. Same rule: inside the volume (`/data/documents-inbound`). |
| `DOCUMENTS_TEMP_DIR` | Optional. The one directory this process uses for short-lived files: today, the ZIP built for a company data export before it is streamed or mailed. Defaults to `<system temp>/invoicerr-temp`; point it at a tmpfs or a size-capped volume on a small host. Each unit of work gets its own `0700` subdirectory, deleted as soon as it is read back, and a directory left by a crash is deleted after 24 hours. The root must be a real directory, not a symlink, owned by the user the backend runs as and with mode `0700`; the sweep only removes directories the application created, so anything else under that root is left alone. |
| `DEFAULT_LOCALE` | Optional. Instance-wide fallback language (`en`, `fr`, `it`, `pl`, `de`, or `pt`) for any document or system email whose client/company/user never set one of their own — see [Document Language](./document-language.md) for the full cascade. Left unset, everything renders in English exactly as before. |
| `CHROMIUM_SANDBOX` | Optional, `auto` by default. Whether the Chromium that renders PDFs runs inside its own sandbox, an extra wall between a malicious document and the rest of the container. `auto` uses the sandbox when the kernel and the container runtime allow it, and otherwise renders without it and logs a warning once. `on` refuses to render without it; `off` never uses it. Docker's default seccomp profile blocks the user namespaces the sandbox needs, so `auto` falls back; see [Chromium sandbox](#chromium-sandbox) to turn it on. |
| `PDF_RENDER_CONCURRENCY` | Optional, `4` by default. How many PDFs one process renders at once; further requests wait their turn. Up to this many Chromium pages stay open between renders so the next one starts faster, which costs memory even when idle. A company data export renders this many of its documents at once. |
| `DOCUMENT_ACTION_CONCURRENCY` | Optional, `2` by default. How many queued document jobs (sends, transmissions, scheduled documents, background sweeps) one process runs at once. Several jobs at once keep one slow send (mail server, e-invoicing platform) from holding up the others, at the price of more memory and, under heavy load, slower pages: set `1` on a host short of memory or CPU. PDF renders inside that process stay capped by `PDF_RENDER_CONCURRENCY`, and each extra job can hold a database connection, so keep `DATABASE_POOL_MAX` at least this value plus two. With `docker-compose.scale.yml`, it applies per worker container. A value that is not a positive integer falls back to `2` with a warning in the logs. |
| `PDF_RENDERER_URL` | Optional, unset by default. Address of a [dedicated PDF renderer](#dedicated-pdf-renderer) such as `http://pdf:3002`. When set, this container sends the HTML to that renderer and never starts Chromium itself. |
| `PDF_RENDERER_TIMEOUT_MS` | Optional, `60000` by default. How long a render may take on the dedicated renderer before the request fails with a 503 (`PDF_RENDERER_UNAVAILABLE`). At least `1000`. |
| `PDF_RENDERER_TOKEN` | Optional. A shared secret: set the same value on the renderer and on every container that calls it, and the renderer refuses any render without it. |
| `JOB_QUEUE_BACKEND` | Optional, `bullmq` by default. Which broker carries background jobs: `bullmq` (on the Redis above) or `nats` (NATS JetStream, see `NATS_URL`). Redis stays required in both cases. Set the same value on every container; jobs still waiting in one broker are not moved when you switch. See the developer guide's job queue page for what `nats` changes. |
| `NATS_URL` | Only with `JOB_QUEUE_BACKEND=nats`. The NATS server, with JetStream enabled (`nats-server -js`), for example `nats://nats:4222`; several servers separated by commas, credentials allowed in the URL. |
| `NATS_QUEUE_PREFIX` | Optional, `invoicerr` by default. Prefix of the streams and key-value buckets created on the NATS server; give each instance sharing one server its own. |
| `NATS_REPLICAS` | Optional, `1` by default. How many copies of each stream and bucket a NATS cluster keeps: `1`, `3` or `5`, at most the number of servers. Existing ones are moved to this count at boot. Any other value stops the boot with an error. |
| `NATS_ACK_WAIT_MS` | Optional, `60000` by default. How long a running job may go without a heartbeat (milliseconds, at least `1000`) before NATS gives it to another worker. A job given out a second time while still marked running fails, as with BullMQ. |
| `SESSION_CACHE_TTL_MS` | Optional, `10000` (10 seconds) by default. How long the API keeps a signed-in session in memory instead of reading it from the database on every request. Sign-outs, company switches and membership or role changes are still seen by the very next request. `0` turns the cache off. |
| `DISABLED_SELLER_COUNTRIES` | Optional, empty by default. Comma-separated ISO 3166-1 alpha-2 codes of countries this instance does not serve as a company's own country (e.g. `XX,YY`). Such a country is not offered when creating a company or changing its country, and the API refuses it with the error code `SELLER_COUNTRY_DISABLED`. Clients, suppliers and invoices to buyers in that country stay possible. A company already established there keeps reading and exporting its documents, receiving supplier invoices and recording payments, but issuing new documents is refused with the same code. No notice is shown at sign-in: the refusal message appears on the action itself. Left unset, every country with a data file stays available. |
| `ADDRESS_AUTOCOMPLETE_URL` | Optional, empty by default. Turns on address suggestions (street, house number, postcode, city, country) while typing a client's or your company's address - see [Address autocomplete](#address-autocomplete) below. |
| `ADDRESS_AUTOCOMPLETE_API_KEY` | Optional. The backend sends this value as `X-Api-Key` to the configured HTTPS Photon server. Leave it unset for keyless servers. |
| `CASH_RECORDING_PUBLISHER_NAME` / `CASH_RECORDING_PUBLISHER_REPRESENTATIVE` / `CASH_RECORDING_PUBLISHER_CITY` / `CASH_RECORDING_MARKETED_SINCE` | Optional. The publisher's details printed on the French payment-records attestation: company name, signatory, city of signature, first marketing date. Left unset, the line stays blank - see [Payment records](./billing/payment-records.md). |
| `METRICS_ENABLED` / `METRICS_TOKEN` / `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional, off by default. Prometheus metrics and OpenTelemetry traces for a monitoring stack you run yourself - see [Monitoring](./monitoring.md). |
| `SENTRY_DSN` / `SENTRY_FRONTEND_DSN` / `SENTRY_ENVIRONMENT` | Optional, off by default. Report backend and browser errors to a Sentry-compatible server such as GlitchTip, only for users who explicitly agreed, with users, IP addresses, cookies, headers and request bodies removed - see [Error tracking](./error-tracking.md). |

Make sure port 80 is available on your host machine, or change the port mapping.

## Chromium sandbox

PDFs are rendered by a headless Chromium inside the container, which runs as a non-root user. On top of
that, Chromium can isolate each page in its own sandbox, which needs Linux user namespaces. Docker's
default seccomp profile blocks them, so with the default `CHROMIUM_SANDBOX=auto` the log says
`Chromium sandbox unavailable, falling back to --no-sandbox` and PDFs render without it. To render
inside the sandbox, relax seccomp for the `invoicerr` service and make the sandbox mandatory:

```yaml
services:
  invoicerr:
    security_opt:
      - seccomp=unconfined # or seccomp=/path/to/profile.json allowing clone/unshare with CLONE_NEWUSER
    environment:
      - CHROMIUM_SANDBOX=on
```

No extra capability (`cap_add`) is needed. `seccomp=unconfined` lifts the system call filter for the
whole container: a custom profile, Docker's default one plus `clone`, `unshare` and `setns`, is the
narrower choice. CI renders a PDF both ways on every change to the image (`docker-smoke.yml`).

## Dedicated PDF renderer

By default every Invoicerr container renders its PDFs with its own headless Chromium. Under heavy
load, a Chromium crash or a memory spike then takes the API down with it. The same image can run as
a renderer only, with `ROLE=pdf`: a small HTTP server on port `3002` (`PDF_RENDERER_PORT`), with no
database and no Redis. Give the API and the workers `PDF_RENDERER_URL` and they send it the HTML
instead of starting Chromium.

`docker-compose.scale.yml` already contains a `pdf` service wired this way:

```bash
docker compose -f docker-compose.yml -f docker-compose.scale.yml up -d --scale pdf=2
```

- `GET /healthz` answers as soon as the process is up, `GET /readyz` only once Chromium is launched.
- If the renderer is down, slow or crashes on a document, the API answers `503` with the code
  `PDF_RENDERER_UNAVAILABLE` instead of hanging; the client can retry.
- Set `PDF_RENDER_CONCURRENCY` on the renderer, where the pages are. On the API it no longer matters.
- Set `PDF_RENDERER_TOKEN` on all three services if anything else can reach port `3002`.

Chromium is started with `--disable-dev-shm-usage` in every mode, so Docker's 64 MB `/dev/shm` is
no longer a limit; the compose file still gives the renderer `shm_size: 256m`.

## HTTP on a LAN or HTTPS behind a reverse proxy

Session cookies follow the scheme of `APP_URL`: `Secure` for `https://`, plain for `http://`. A
browser drops a `Secure` cookie received over plain HTTP, so `APP_URL` must be the exact address
users type, scheme included.

**Over plain HTTP on a local network.** Map a port and give that address:

```yaml
ports:
  - "8181:80"
environment:
  - APP_URL=http://nas.local:8181
```

Sign-in works, and the backend logs one warning at boot: passwords and session cookies travel
unencrypted, so anyone on the same network can read them. Keep this for a network you trust, never
for an instance reachable from the internet.

**Over HTTPS behind a reverse proxy** (Caddy, Traefik, nginx, a Cloudflare tunnel). The proxy
terminates TLS and forwards to the container's port 80:

```yaml
environment:
  - APP_URL=https://invoicerr.example.com
  - TRUST_PROXY_HOPS=2
```

`APP_URL` is the public `https://` address, never the internal `http://` one the proxy forwards to.
`TRUST_PROXY_HOPS` counts the HTTP proxies in front of the app, the container's own nginx included,
so that rate limits apply per client rather than to the proxy's address.

:::info[When sign-in fails]
The sign-in page names the cause:

- **This address cannot sign in**: the page was opened from an address that is neither `APP_URL`
  nor listed in `CORS_ORIGINS` (for example by IP while `APP_URL` uses a host name). Open the
  `APP_URL` address, or add the other one to `CORS_ORIGINS`.
- **Signed in, but no session was kept**: the browser dropped the session cookie, usually because
  `APP_URL` says `https://` while the page was opened over `http://`. Open the `https://` address,
  or set `APP_URL` to the `http://` one.
:::

## Response compression

The container's nginx compresses what it sends when the browser asks for it (`Accept-Encoding: gzip`),
with nothing to configure:

- The app's JavaScript, CSS and HTML are compressed once when the image is built, and nginx sends the
  stored `.gz` file. The first page load drops from about 1.5 MB to about 420 KB.
- API responses over 1 KB in JSON, XML, CSV or plain text are compressed on the fly, typically by 70
  to 85 percent.
- PDFs, zip archives, images and the live event streams are sent as they are, as are sign-in and
  session responses (`/api/auth`).

A reverse proxy in front (Caddy, Traefik, nginx, Cloudflare) passes these responses through unchanged:
it does not compress them a second time. API clients that send no `Accept-Encoding` header, such as
`curl` without `--compressed`, keep receiving uncompressed responses.

## Address autocomplete

Off by default: leave `ADDRESS_AUTOCOMPLETE_URL` unset and the address fields work exactly as
before, plain text, with zero outbound requests. Setting it points this instance at a
[Photon](https://github.com/komoot/photon) geocoder (the same OpenStreetMap data as Nominatim, but
built for type-ahead - Nominatim's own usage policy explicitly forbids autocomplete). Your browser
never talks to Photon directly: the frontend calls this backend, which proxies the request to
whichever server you configured, so the choice below stays server-side and the request is
authenticated and rate-limited like any other endpoint. The suggestion list credits OpenStreetMap
("© OpenStreetMap contributors", linked to its copyright page), as its licence requires.

Choose a Photon server. Set its base URL without the final `/api/`, which Invoicerr appends.

- **`https://photon.komoot.io`** - komoot's own free server. The quickest way to turn this on, but it
  is shared and fair-use only ("extensive usage will be throttled or completely banned", per its own
  terms) - fine for a small/personal instance, not appropriate for a large one.
- **Your own Photon container**, e.g. `http://photon:2322` on the same Docker network.
  Photon's search index ranges from a few GB for
  one country to 100GB+ for the whole planet, which is why it is never bundled into the Invoicerr
  image itself. See the [Photon repository](https://github.com/komoot/photon) for the container image
  and how to build or download an index.
- **[ChibiGeo](https://chibigeo.com/docs/api-doc/)**, a hosted Photon service. Its free Hobby
  plan covers personal projects and testing (2,500 requests per day, 1 request per second,
  burst of 3). Invoicing clients is commercial use. For occasional use, the
  [Business pack](https://chibigeo.com/terms-and-conditions/) includes 250,000 requests
  without a subscription or expiry. Each successful lookup while typing counts separately.
  The free allowance remains personal only when the pack runs out.

For a keyless server, add only the URL to the Invoicerr service's `environment` list.

```yaml
- ADDRESS_AUTOCOMPLETE_URL=https://photon.komoot.io
```

For ChibiGeo, create a server key and set `PHOTON_API_KEY` in the environment where you run
Docker Compose. Use these entries instead of the keyless example above.

```yaml
- ADDRESS_AUTOCOMPLETE_URL=https://app.chibigeo.com/v1/photon
- ADDRESS_AUTOCOMPLETE_API_KEY=${PHOTON_API_KEY:?Set PHOTON_API_KEY}
```

Invoicerr sends the key in the `X-Api-Key` header from the backend. Use a direct HTTPS URL
for any provider that requires a key. Authenticated requests reject redirects. If the lookup
fails, users can still enter addresses manually.

Partial addresses leave your server as users type. As described in
[ChibiGeo's privacy policy](https://chibigeo.com/privacy-policy/), Cloudflare can process the
full request, including the query and your server's IP address, outside the EU/EEA.

## Email delivery

Invoicerr needs to send emails (quote/invoice notifications, signature links). This is configured on
**two levels**:

- **Instance level** — the `MAIL_PROVIDER`/`SMTP_*`/`RESEND_API_KEY` variables below,
  set once for the whole deployment. Choose **one** provider with `MAIL_PROVIDER`, or leave it unset
  to auto-detect: `RESEND_API_KEY` present selects Resend (it wins even if `SMTP_HOST` is also set),
  otherwise SMTP is used.
- **Company level** — each company can set its own mail server in **Settings → Mail** (SMTP or
  Resend). A company's own server, when set, is used for everything that company sends, instead of
  the instance-level one below; a company that never configures one keeps using the instance level.
  A send is refused (never silently dropped) only if **neither** level is configured.

<Tabs>
<TabItem value="smtp" label="SMTP (default)">

```yaml
- MAIL_PROVIDER=smtp # can be omitted, this is the default
- SMTP_HOST=smtp-relay.example.com
- SMTP_USER=username@example.com
- SMTP_FROM=user-from@example.com # optional, defaults to SMTP_USER
- SMTP_PASSWORD=your_smtp_password
- SMTP_PORT=587 # default SMTP port for TLS
- SMTP_SECURE=false # set to true if your SMTP server requires a secure connection
```

| Variable | Description |
| --- | --- |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` | Credentials and server used for sending emails |
| `SMTP_FROM` | Optional — sender address. Defaults to `SMTP_USER` if omitted |
| `SMTP_PORT` | SMTP port (default `587`) |
| `SMTP_SECURE` | Set to `true` if your SMTP server requires a secure connection |

:::info
Brevo (formerly Sendinblue) has no dedicated provider any more — use its own SMTP relay
(`smtp-relay.brevo.com`) with this SMTP option instead.
:::

</TabItem>
<TabItem value="resend" label="Resend">

```yaml
- MAIL_PROVIDER=resend
- RESEND_API_KEY=your_resend_api_key
- MAIL_FROM=user-from@example.com # optional, falls back to SMTP_FROM/SMTP_USER
```

| Variable | Description |
| --- | --- |
| `RESEND_API_KEY` | API key for sending emails via the [Resend](https://resend.com/) HTTP API instead of SMTP |
| `MAIL_FROM` | Optional — sender address. Falls back to `SMTP_FROM`, then `SMTP_USER`, if unset |

:::info
Setting `RESEND_API_KEY` alone, with `MAIL_PROVIDER` left unset, also selects Resend — it takes
priority over SMTP whenever both are present in the environment.
:::

</TabItem>
</Tabs>

## Instance operators

Most actions in Invoicerr are scoped to one company. A small number of actions are **instance-wide**
instead — they act across every company on this deployment at once. Today there is exactly one:
resetting the whole instance (Settings → Danger Zone → "Reset instance"), which permanently deletes
every company, user and document, then signs everyone out.

Nobody can do this by default. Set `INSTANCE_OPERATOR_EMAILS` to a comma-separated (case-insensitive)
list of e-mail addresses to name who can:

```yaml
- INSTANCE_OPERATOR_EMAILS=you@example.com,co-admin@example.com
```

Leaving it unset means no instance operator exists at all — the reset screen never appears, and the
underlying API routes refuse every caller.

The instance-reset feature itself is unavailable entirely on a hosted (SaaS) deployment, regardless
of this variable — the screen and its routes are hidden as if they did not exist, not merely
forbidden.

The SAME `INSTANCE_OPERATOR_EMAILS` list also decides who sees the
[security banner](./security-updates.md) on a self-hosted instance, and who can read
`GET /api/backup/status` (instance file-backup status), which used to trust any company's OWNER and
now requires a real instance operator instead — on self-hosted **and** on a hosted deployment alike
(unlike the reset feature, backup status is not hidden on SaaS).

:::danger
An instance reset is irreversible and cannot be scoped to "just one company" — it takes down every
company on the deployment. It still requires a fresh e-mailed confirmation code and typing
"RESET INSTANCE" exactly, but there is no undo once it runs.
:::
