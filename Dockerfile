FROM --platform=$BUILDPLATFORM node:26.13.1-bookworm AS backend-builder
# PDF rendering uses `playwright-core` (not the full `playwright` package), which — unlike the
# `puppeteer` it replaced — bundles no browser at all and downloads nothing on `npm ci`, so there is
# no equivalent of puppeteer's old ~750MB postinstall fetch to skip here. The runtime stage still
# points the app at the Chromium already present in the base image (CHROMIUM_EXECUTABLE_PATH below).
#
# bookworm, not bullseye: matches the runtime stage's own Debian release (server-image is
# nginx:bookworm). 26, not 24: matches the runtime's Node, so native deps never cross a Node-ABI
# boundary between builder and runtime. `.nvmrc` is the source of truth for every other tool; this
# tag and the guard at the bottom of this file are the two places Docker has to state it again.

WORKDIR /app

COPY backend/package.json backend/package-lock.json ./
COPY backend/.npmrc .npmrc
COPY backend/prisma ./prisma

# Lifecycle scripts stay on here: the @prisma/engines postinstall fetches the engines the runtime
# image uses for `prisma migrate deploy` at startup.
RUN npm ci # NOSONAR - @prisma/engines postinstall is required, versions pinned by the lockfile

COPY backend/. .

RUN DATABASE_URL=not_required ./node_modules/.bin/prisma generate --schema=prisma/schema.prisma
RUN npm run build
# The whole node_modules tree is copied into the runtime image below; the PDF parser the tests use,
# and its native canvas binaries (about 100 MB), have no use there.
RUN rm -rf node_modules/pdfjs-dist node_modules/@napi-rs/canvas*

FROM --platform=$BUILDPLATFORM node:26.13.1-bookworm AS frontend-builder
# Matches backend-builder's version for consistency only; this stage has no native deps.

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
# esbuild is the only frontend dependency with an install script, and it runs without it.
RUN npm ci --ignore-scripts

COPY frontend/. .
# The redaction rules shared with the backend (`frontend/src/lib/error-tracking-scrub.ts` imports them
# by relative path): copied to the same place relative to /app/src/lib as in the repository, so the
# one file serves both builds.
COPY backend/src/logger/redaction-rules.ts /backend/src/logger/redaction-rules.ts

RUN npm run build

FROM ghcr.io/invoicerr-app/server-image:latest

# The runtime Node comes from that base image, not from this file: if it is still on Node 24 while
# the builders above are on 26, every native module installed here was built for another ABI. Fail
# the image build instead of shipping it. Fix: publish invoicerr-app/server-image with Node 26.
RUN node -e "const major = process.versions.node.split('.')[0]; if (major !== '26') { console.error('server-image runs Node ' + process.versions.node + ', this image is built for Node 26: publish invoicerr-app/server-image with Node 26 first'); process.exit(1); }"

# `playwright-core` ships no browser of its own — this points it at the Chromium already baked into
# the base image (`ghcr.io/invoicerr-app/server-image`), the same binary the old PUPPETEER_EXECUTABLE_PATH
# used to name (render-pdf.ts still honours that variable too, as a backward-compatibility alias, for
# self-hosted operators whose own env/compose files still set it).
ENV CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium
ENV NODE_ENV=production

COPY --from=frontend-builder /app/dist /usr/share/nginx/html

COPY --from=backend-builder /app/dist /usr/share/nginx/backend
COPY --from=backend-builder /app/node_modules /usr/share/nginx/backend/node_modules
COPY --from=backend-builder /app/package*.json /usr/share/nginx/backend/
COPY --from=backend-builder /app/prisma /usr/share/nginx/backend/prisma
# `backend/scripts/*.ts` (e.g. release-catalogs.ts, run as `npm run catalogs:release`) are raw
# TypeScript, run via `tsx` — never compiled by `nest build` (outside tsconfig's own `include`).
# `tsx` is present (a devDependency, but `npm ci` above installs it before NODE_ENV=production is
# ever set, and the whole node_modules tree above is copied as-is). Their own imports reach into
# `../src/...` with no file extension, same as `prisma/seed.ts` already does: the COPY just above
# put `dist/src/**` (this stage's OWN compiled output) at `.../backend/src/**` in THIS image, so an
# extensionless `../src/prisma/whatever` resolves to real, already-compiled `.js` here — nothing
# extra to ship for that half, just this one line for the scripts themselves.
COPY --from=backend-builder /app/scripts /usr/share/nginx/backend/scripts
COPY --from=backend-builder /app/package.json /usr/share/nginx/
COPY --from=backend-builder /app/prisma.config.ts /usr/share/nginx/backend
COPY --from=backend-builder /app/prisma.config.ts /usr/share/nginx/backend/prisma
COPY --from=backend-builder /app/prisma.config.ts /usr/share/nginx/backend/src

COPY entrypoint.sh /usr/share/nginx/entrypoint.sh
COPY nginx.conf /etc/nginx/conf.d/default.conf

RUN chmod +x /usr/share/nginx/entrypoint.sh

# Run as an unprivileged user (uid/gid 10001), never root. A remote code execution in the backend, in
# nginx or in the Chromium that renders PDFs (it parses HTML built from invoice data, and public share
# links can trigger a render) must not be root in the container.
#  - nginx: the `user` directive only means something to a root master process, and the pid file
#    moves to /tmp; only the paths it writes at runtime are handed to the user (temp files in
#    /var/cache/nginx, logs, and conf.d, where entrypoint.sh's ENABLE_HSTS edit rewrites
#    default.conf in place).
#  - port 80 stays: Docker (20.10+) sets net.ipv4.ip_unprivileged_port_start=0 in every container,
#    so a non-root process may bind it without any capability. The Helm chart sets the same sysctl.
#  - /data is the documents volume of docker-compose.yml and of the Helm chart: a NEW named volume
#    copies this directory's owner, so it starts out writable. A volume created by an older, root
#    image stays root-owned; entrypoint.sh detects that and prints the one-line fix.
#  - the two .documents-* directories are the archive and inbound defaults when DOCUMENTS_ARCHIVE_DIR
#    and DOCUMENTS_INBOUND_DIR are not set (relative to the backend's working directory).
# Escape hatch for an operator who cannot fix volume ownership yet: run the container as root
# (`user: "0:0"` in compose), which behaves exactly like the images before this change.
RUN groupadd --system --gid 10001 invoicerr \
 && useradd --system --uid 10001 --gid 10001 --create-home --home-dir /home/invoicerr \
      --shell /usr/sbin/nologin invoicerr \
 && sed -i -e '/^user /d' -e 's|^pid .*|pid /tmp/nginx.pid;|' \
      -e '/^worker_processes/a worker_shutdown_timeout 20s;' /etc/nginx/nginx.conf \
 && mkdir -p /data /var/cache/nginx /var/log/nginx \
      /usr/share/nginx/backend/src/.documents-archive /usr/share/nginx/backend/src/.documents-inbound \
 && touch /usr/share/nginx/html/config.json \
 && chown -R 10001:10001 /data /var/cache/nginx /var/log/nginx /etc/nginx/conf.d \
      /usr/share/nginx/html/config.json \
      /usr/share/nginx/backend/src/.documents-archive /usr/share/nginx/backend/src/.documents-inbound \
 && grep -q '^pid /tmp/nginx.pid;' /etc/nginx/nginx.conf \
 && grep -q '^worker_shutdown_timeout 20s;' /etc/nginx/nginx.conf

USER 10001:10001

# Graceful stop (entrypoint.sh's graceful_stop). The base image inherits nginx's SIGQUIT, which Node
# does not handle (the backend died mid-request), and dumb-init's default sends the signal to every
# process at once. SIGTERM to the entrypoint shell alone lets it drain nginx before the backend.
# worker_shutdown_timeout above bounds how long nginx waits for open connections (SSE streams never
# end on their own); keep the orchestrator's grace period above it.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/dumb-init", "--single-child", "--"]

EXPOSE 80

# Which commit this image was built from — deliberately the LAST thing in the file.
# `GIT_REVISION` changes on every build, so anything placed after an instruction that consumes it is
# rebuilt every time; keeping these at the very end leaves every expensive layer above cacheable.
#
# Without this, "what is actually running in production?" has no answer that does not go through the
# registry API: `docker image inspect` on the deployed container shows the tag and the digest but
# nothing tying either to a commit, and a moving branch tag (`:compliance-engine-v2`) points at a
# different commit every build. Measured 2026-09-14 on the live deployment: the running image's
# commit could only be GUESSED, by correlating the image's build timestamp with the git log to
# within two minutes — and reading it from GHCR needed a token scope we did not have. A label costs
# nothing and turns that guess into a fact.
#
# The value is also exposed as an env var so it can be read from INSIDE the container (a shell, a
# future health endpoint) without a Docker socket — the label alone is only visible to whoever can
# inspect the image.
ARG GIT_REVISION=unknown
ARG GIT_REF_NAME=unknown
LABEL org.opencontainers.image.revision=$GIT_REVISION \
      org.opencontainers.image.version=$GIT_REF_NAME \
      org.opencontainers.image.source=https://github.com/invoicerr-app/invoicerr \
      org.opencontainers.image.title=invoicerr
ENV INVOICERR_REVISION=$GIT_REVISION \
    INVOICERR_REF_NAME=$GIT_REF_NAME

CMD ["/usr/share/nginx/entrypoint.sh"]
