---
sidebar_position: 14
---

# Continuous Integration

This page documents the parts of `.github/workflows/` a contributor is likely to run into, beyond
the test suites already covered in `CLAUDE.md`'s own CI section.

## Merge queue

Pull requests into `dev` are merged through GitHub's merge queue, never with the merge button
directly. A maintainer adds an approved pull request to the queue; GitHub then builds a temporary
`gh-readonly-queue/dev/pr-<number>-<sha>` branch holding the current `dev`, every pull request
ahead in the queue, and this one, runs the required checks on it, and merges only if they pass. A
pull request whose queue run fails is removed from the queue and stays open.

This is why the workflows that produce required checks listen to `merge_group` next to
`pull_request`:

| Workflow | Required check |
| --- | --- |
| `cypress.yml` | `tests-green` |
| `scenarios.yml` | `scenarios-green` |
| `dco.yml` | `Sign-off check` |
| `codeql.yml` | `Analyze (actions)`, `Analyze (javascript-typescript)` |

A workflow added later that should gate merges needs the same trigger, otherwise the queue waits for
a check that never reports. Under `merge_group` there is no `github.event.pull_request`: `dco.yml`
reads the pull request number from the queue branch name instead. Path filters do not apply to
`merge_group`.

:::info[SonarCloud is not a queue check]
SonarCloud analyzes pull requests, `dev` and `main`, never a queue branch, and its quality gate is not
a required check: it informs the review of the pull request, before it is queued, without blocking.
:::

### SonarCloud analysis

`sonarcloud.yml` runs the scanner with the settings in `sonar-project.properties` at the repository
root: the project key, what counts as source and as test, the analysis exclusions and the coverage
reports. Those settings live in the file, not in the SonarCloud project settings.

- **Pull requests.** The workflow starts when Tests completes (`workflow_run`), so the analysis can
  import the coverage that run uploaded: `backend-tests` and `lint` run Vitest with `--coverage` and
  upload `coverage-backend` and `coverage-frontend`. Because it runs from `dev` and not from the pull
  request, it has the `SONAR_TOKEN` secret for a fork's pull request too. It never executes the pull
  request's code; it only checks out the commit and reads two lcov files. The result decorates the
  pull request.
- **`dev` and `main`.** A push reuses the coverage of the successful Tests run the merge queue made for
  the same commit, and analyzes without coverage when there is none.
- **Quality gate.** `sonar.qualitygate.wait=false`, and the check is not in the `dev` ruleset, so a
  failed gate shows on the pull request without blocking the merge.
- **Turning it on.** CI analysis and SonarCloud's automatic analysis cannot both run on the project.
  Until the repository has a `SONAR_TOKEN` secret, the job skips and automatic analysis (no coverage)
  keeps decorating pull requests. To switch, create the token in SonarCloud, add it as the
  `SONAR_TOKEN` repository secret, and turn off Automatic Analysis in the project's Analysis Method
  page at the same time.

### SonarCloud false positives

A finding that is not a real problem is marked on its own line with `NOSONAR` and a one-line reason
(`// NOSONAR - XML namespace identifier, never fetched`, `# NOSONAR - ...` in a Dockerfile, a shell
script or YAML), never worked around by changing behavior. Typical cases in this repository: XML
namespace and schema URIs (`http://...` identifiers imposed by a published schema), cipher modes a
government API imposes (AT, KSeF), and test or operator tooling resolved from the `PATH`. The comment
has to sit on the line SonarCloud reports, so a call the formatter would split goes through a small
helper whose single line carries it (see `execPrisma` in `backend/src/prisma/sync-schema.ts`).

Archived load-test results under `e2e/load/results/**` are kept as evidence of past campaigns and are
not maintained code. They are excluded from the analysis in `sonar-project.properties`, not edited.

## Draft pull requests and the `ci:full` label

A draft pull request does not run Cypress (`cypress-run`, `cypress-run-saas`, `cypress-run-demo`) or
the Business Scenarios matrix, so that drafts do not hold the runners the merge queue needs. The other
jobs of `cypress.yml` run as usual.

| Pull request | Cypress and scenarios | `tests-green` and `scenarios-green` |
| --- | --- | --- |
| draft without `ci:full` | skipped | fail |
| draft with `ci:full` | run | follow the results |
| ready for review | run | follow the results |

- **A red aggregator on a draft is expected.** The skipped jobs make it fail, with an error naming the
  label, so it cannot pass for a run that tested nothing.
- **To get a green CI before marking a pull request ready**, add `ci:full`: it starts the full run,
  and later pushes keep running it. Removing the label takes effect at the next push.
- **Marking the pull request ready** starts the full run by itself (`ready_for_review`).
- `merge_group` and `push` runs are not affected.

Adding any other label starts a run in which every job is skipped, and it cancels nothing. GitHub does
not evaluate the name of a skipped job, so the two aggregators of that run are listed as their raw
name expression, not as `tests-green` and `scenarios-green`: they report nothing under the required
names. Keep it that way, a skipped required check counts as passed.

## Backend tests run without Internet

The backend test steps of `cypress.yml` (`backend-tests`, `queue-integration` and `nats-integration`)
run through `.github/scripts/no-internet.sh`. It refuses any outbound traffic that does not go to the
runner itself, so only the local service containers answer (PostgreSQL, Redis, and Mailpit or NATS
where a job starts them). A test that fails there with a connection error on a remote host is calling
out: stub the call, do not lift the block. A suite that needs a real remote API belongs in the live
workflows (see [live testing](./live-testing.md)). A new backend test step uses the same script.

The script also prints how many packets it refused, which shows calls that the code catches and
ignores. It only sees code that a test runs.

## Dependencies that are handed invoice content

`renovate.json` keeps the libraries that receive invoice content (format converters, XML builder,
parser and validators, PDF and signing libraries) out of the grouped weekly updates: each gets its own pull request, labelled
`invoice-data`. Read the changelog before merging. A new library of this kind is added to that list.
`@digitalia/fatturapa` stays at `1.3.1` or lower, because later versions send the invoice to a remote
API.

## Promotion to main

`main` only receives `dev`: a pull request targeting `main` has to come from this repository's `dev`
branch. The `main-promotion-only` job in `cypress.yml` fails every other pull request into `main`, and
`tests-green` depends on it, so the rule is enforced through the check `main` already requires instead
of a branch protection rule kept somewhere out of sight. The promotion itself, `merge_group` runs and
pushes to `main` all pass: the job only judges a `pull_request` whose base is `main`. A fork naming its
own branch `dev` is refused too, since the head repository must be this one.

## Workflow rules

SonarCloud analyzes `.github/workflows/` too. A step added to a workflow follows the same rules as
the existing ones:

- **No lifecycle scripts.** Install with `npm ci --ignore-scripts`. A package that needs its
  postinstall gets it as an explicit step instead: `./node_modules/.bin/cypress install` downloads
  the Cypress binary, `./node_modules/.bin/playwright-core install chromium` the PDF browser.
- **No `npx`.** Call the binary the lockfile installed, `./node_modules/.bin/<tool>`. `npx` installs
  a missing package on demand, at whatever version the registry serves that day. A tool no project
  depends on is installed once, at an exact version, with `npm install --prefix /tmp/ci-tools
  --no-save --ignore-scripts <name>@<version>` (see `lighthouse.yml`).
- **Actions pinned by commit SHA**, with the version in a trailing comment
  (`uses: actions/checkout@<sha> # v4`). Renovate keeps both up to date.
- **Least privilege.** The workflow declares a read-only floor at the top (`contents: read`,
  `pull-requests: read` for `dco.yml`, or `{}`), and each job that needs more declares its own
  block. A job-level block replaces the top-level one, so it restates `contents: read` when the job
  checks out the repository. Examples: `packages: write` to push an image, `security-events: write`
  to upload a SARIF report, `pages: read` for `actions/configure-pages`, `pages: write` and
  `id-token: write` only on the job that deploys to GitHub Pages.
- **No `${{ }}` inside a script.** A value from the event, an input, a matrix, `needs` or another
  step's output goes through `env:` and is read as `"$NAME"`. GitHub substitutes `${{ }}` before the
  shell parses the line, so a branch name or a tag containing shell syntax would run as code. The
  rule applies to every expression, not only attacker-controlled ones, so a reviewer never has to
  decide which values are safe.
- **The backend boots from a finished build.** A job that needs a running backend runs
  `npm run build`, then starts it with `npm run start:test:built` (`node dist/src/main` with
  `.env.test`). Never `npm run start:test` in CI: `nest start --watch` copies the `data/*.json`
  catalogues into `dist/` asynchronously and can start the app before they land, which boots it with
  an empty country catalogue and fails specs far from the cause. The country loader refuses an empty
  catalogue directory, so if the files are ever missing the backend exits at boot instead of
  reseeding every country away.
- **A new commit cancels the earlier runs of its pull request.** Every workflow triggered by
  `pull_request` declares a `concurrency` group keyed on the workflow and the pull request number,
  with `cancel-in-progress` true only for `pull_request` events. Runs for `push`, `merge_group`,
  `schedule` and `workflow_dispatch` get a group of their own and are never cancelled, so the merge
  queue and `dev` are not affected. A workflow added later with a `pull_request` trigger copies the
  same block. A workflow that also listens to `labeled` or `unlabeled` sends any label it does not act
  on to a group of its own (`cypress.yml`, `scenarios.yml`, `docker-pr.yml`, `api-latency.yml`,
  `load-profile.yml`, `migration-safety.yml`): automation labels a pull request seconds after it opens, and in the pull
  request's group that run would cancel the opened run.
- **CI Postgres runs with trust auth.** Service containers set `POSTGRES_HOST_AUTH_METHOD: trust`
  and connection strings carry no password. The database is reachable only from the runner and is
  thrown away with the job.

## How the specs are split across shards

`cypress-run` has six shards. `e2e/scripts/shard-specs.sh` spreads the specs found on disk by
duration: longest first, each onto the least loaded shard. The job fails if the split misses or
repeats a spec.

Durations are in `e2e/spec-durations.txt`. A new spec needs no entry: it runs with a default duration.
When shard times drift apart, refresh the file from the shard logs of recent runs (the time between a
spec's `##[group]` and `##[endgroup]` lines).

## External services in the required e2e lane

The `cypress-run` shards gate every merge, so a spec there never waits on a public server it does not
control: a slow or unavailable sandbox would block the merge queue for a reason unrelated to the
change under test. When the backend calls an outside service, the spec points it at a local fake
started from `e2e/cypress.config.ts` instead:

- a URL stored on a row (PDP, SdI, the Portuguese AT webservice) is written by the spec itself,
  toward a fake on an ephemeral port;
- a URL the backend reads from its environment at boot uses a fixed port and a variable set for the
  e2e stack: `ADDRESS_AUTOCOMPLETE_URL` (Photon, port 19876, set in `cypress.yml`),
  `KSEF_TEST_API_URL` (KSeF test API, port 19877, set in `backend/.env.test`) and
  `CHORUS_PRO_SANDBOX_URL` (both PISTE sandbox hosts, port 19878, set in `backend/.env.test`);
- the company register search (`GET /api/company-lookup`), which the onboarding wizard awaits
  before its company step, is answered in the browser: a spec that drives the wizard with a country
  that has a register calls `cy.stubCompanyLookup()` before it. Without it, a register that hangs
  holds the wizard for up to eight seconds per provider in the chain, longer than the spec waits.
  `18-onboarding-wizard.cy.ts`, which tests the lookup itself, is stubbed the same way by default.

The real registers are checked by `company-lookup-live.yml`, every night and from the "Run workflow"
button, never on a pull request or in the merge queue. It runs
`backend/src/modules/company-lookup/company-lookup.live.spec.ts` and `18-onboarding-wizard.cy.ts`
with `COMPANY_LOOKUP_LIVE=1`, which turns the stub off and opens the spec's live-only test. A red run
there means a register changed or is down; it blocks no merge.

The KSeF and Chorus Pro variables only repoint the test or sandbox environment: a channel connected
in production always talks to the real authority, and a unit test next to each client guards that.
The real round trip with each authority belongs in a `*.live.spec.ts` run by `compliance-live.yml`
(see [Live Testing](./live-testing.md)).

## Release notes and the Discord announcement

`.github/release.yml` groups pull requests into the categories GitHub's "Generate release notes"
uses, by label: Features (`feature`), Fixes (`bug`), Per-country compliance (`compliance`),
Documentation (`documentation` or `docs`), Dependencies (`dependencies`), and everything else under
Other Changes.

`release-labels.yml` adds one of these labels when a pull request is opened, reopened or edited:

| Pull request | Label |
| --- | --- |
| `deps` scope | `dependencies` |
| `feat`, `fix` or `docs` touching a country data file or a country page | `compliance` |
| `feat` | `feature` |
| `fix` | `bug` |
| `docs` | `documentation` |

:::info[Setting the label by hand]
A category label already on the pull request is left alone, including one the workflow added itself:
the first label stays. Change it by hand after a retitle (`feat` to `fix`) or a change of scope (a
country file pushed after the label was added). Set it yourself for a pull request from a fork, which
the workflow skips, or when the title does not describe the change.
:::

A published **pre-release** is announced on Discord by the `announce` job of `docker-publish.yml`,
through a webhook kept as the `DISCORD_RELEASES_WEBHOOK` repository secret. That job declares
`needs: [prepare, merge]`, so it starts only once the release's manifest list exists at ghcr.io.
Three things suppress it: a platform build that fails, a manifest list that cannot be created, and
the Trivy gate that closes `merge` (`exit-code: 1` on a fixable CRITICAL finding), which fails the
job after the image is already published. An announcement therefore never points at a tag that
answers "manifest unknown"; the price is that a CRITICAL finding also silences the announcement for
an image a reader can already pull. Nothing about the `:latest` decision moves: `prepare` still
makes it, and a full release (the pre-release checkbox left unticked) is never announced.

The message itself is built by `.github/scripts/announce-prerelease.sh`. Run it with `DRY_RUN=1` and
the `RELEASE_*` variables to print the exact payload without posting anything:

```bash
DRY_RUN=1 \
  RELEASE_TAG=26.11.0-beta.1 \
  RELEASE_URL="$(gh release view 26.11.0-beta.1 --json url --jq .url)" \
  RELEASE_BODY="$(gh release view 26.11.0-beta.1 --json body --jq .body)" \
  .github/scripts/announce-prerelease.sh
```

`RELEASE_BODY` is the body GitHub generated, which opens with an HTML comment naming
`.github/release.yml`. GitHub hides that comment, Discord would print it, so the script drops HTML
comments and the blank lines they leave at the top before cutting to 1500 characters: the printed
description starts at the first heading (`## What's Changed`), never at the comment.

Without the secret configured, the job logs a notice and skips cleanly rather than failing the
release.

## Documentation build

The changelog at `/changelog` is generated at build time: `documentation/scripts/fetch-changelog.mjs`
fetches every published release and writes one post per release into `documentation/changelog/`.
Docusaurus compiles those posts as MDX, so `documentation/scripts/changelog-post.mjs` makes each
release body MDX-safe first: HTML comments (GitHub's generated notes open with one) are dropped, and
`{`, `}` and `<` outside code are escaped. Its tests run with `npm test` in `documentation/`.

`docs.yml` runs those tests and the full site build on every pull request to `dev` or `main` that
touches `documentation/`. `docs-deploy.yml` builds and publishes the site after a push to `dev`.
A release body is not part of any pull request, so a new kind of breakage in release notes still
shows up first on the next deploy or the next documentation pull request.

### Audience measurement on the documentation site

`docs-deploy.yml` passes two repository variables to the build: `DOCS_UMAMI_URL` as `UMAMI_URL`
(the full address of the self-hosted Umami tracker script) and `DOCS_UMAMI_WEBSITE_ID` as
`UMAMI_WEBSITE_ID`. When both are set, the site loads the tracker; when either is unset, no script
is added. The application is never measured.

:::warning[Update the legal documents first]
Do not set `DOCS_UMAMI_URL` or `DOCS_UMAMI_WEBSITE_ID` before Section 10 of the Privacy Policy, Section 8 of the Cookies
and Acceptable Use Policy, and the translations of both have been updated. They currently state that
the websites load no analytics.
:::

## DCO check

`dco.yml` runs on every pull request targeting `dev` or `main`. It reads the pull request's commits
through the GitHub API and fails if one of them has no `Signed-off-by` line matching its author, as
required by [`CONTRIBUTING.md`](https://github.com/invoicerr-app/invoicerr/blob/dev/CONTRIBUTING.md).
Merge commits, bot commits and the commits Hosted Weblate makes for translators are skipped, since
none of them can run `git commit -s`. The failing run names each offending commit; fix it with
`git rebase --signoff <base-branch>` and a force-push.

It also runs on every merge queue entry, reading the pull request number from the queue branch
name, so it can be a required check of the queue.

## Backend dependency updates

Two rules for anyone, Renovate included, who changes `backend/package.json` or its lockfile:

- **The NestJS framework packages move together.** `@nestjs/common`, `@nestjs/core`,
  `@nestjs/platform-express` and `@nestjs/testing` are released together and stay on one version.
  `@nestjs/platform-express` imports internals of `@nestjs/core` from the same release, so a lockfile
  that moves it alone breaks every spec that loads an upload controller, and the backend never boots:
  `The requested module '@nestjs/core/internal' does not provide an export named ...`.
- **`multer` is overridden.** `@nestjs/platform-express` pins an exact `multer`, and
  `FileInterceptor` parses uploads with that copy, not with the backend's own dependency. The
  `overrides` entry `"multer": "$multer"` makes both the version `backend/package.json` names. After a
  `multer` update, `npm ls multer` shows a single version, `deduped` under `@nestjs/platform-express`.

## Preview images

To deploy a pull request somewhere and test it, add the `preview` label to it. `docker-pr.yml` then
builds the pull request (amd64 and arm64) and publishes `ghcr.io/invoicerr-app/invoicerr:pr-<number>`.
Every later push to the pull request rebuilds the same tag while the label stays, and a new push
cancels the build still running for the previous one. The run summary gives the `docker pull`
command and the digest.

- Without the label, nothing is built. Removing the label stops later rebuilds and leaves the last
  image in place.
- A pull request from a fork never publishes: its token cannot write packages, so the build is
  skipped rather than failed. A maintainer who wants an image of it pushes the branch to this
  repository first.
- A branch with no pull request open gets an image from **Actions** > **Verify Docker Build (PR)** >
  **Run workflow**, tagged with the branch name or with the tag typed in the form.

:::info[The image is the merge result]
Like every `pull_request` run, the build checks out the pull request merged into its base branch, not
the branch alone. A pull request with merge conflicts gets no run at all until they are resolved.
:::

Old `pr-*` tags are not deleted automatically.

## nginx config smoke test

`nginx-smoke.yml` runs on a pull request that touches `nginx.conf`. It serves a stand-in web root
through `nginx.conf` on `nginx:bookworm`, the base of `server-image`, and checks that `/`, a bundle
under `/assets/` and `/config.json` answer 200 from `/usr/share/nginx/html`, and that a missing bundle
stays a 404. On this base a `location` without a `root` looks under `/etc/nginx/html`, so a file that
exists answers 404, and the browser shows a blank page.

It also starts a stand-in backend on port 3000 and checks compression: a bundle with a `.gz` next to
it is answered from that file (`gzip_static`), a CSS file and a JSON response over 1 KB come back with
`Content-Encoding: gzip`, and the decompressed JSON is byte-for-byte what the backend sent. A PDF, an
SSE stream, an `/api/auth` response, a body under 1 KB and a request without `Accept-Encoding` must
come back uncompressed.

## CSP audit of the built image

`csp-audit.yml` runs on a pull request that touches `frontend/`, the Dockerfile, `entrypoint.sh` or
`nginx.conf`. It builds the image (never pushed), seeds an account and fails on any
Content-Security-Policy violation on a settings tab. See
[Content Security Policy](./content-security-policy.md#the-automated-check).

## Docker image vulnerability scanning (Trivy)

Every image this repository builds and pushes gets scanned for known OS package and Node
dependency vulnerabilities with [Trivy](https://trivy.dev):

- `docker-dev.yml` scans the `dev-...` tag right after pushing it to `ghcr.io`.
- `docker-publish.yml` scans the release (or `:test-workflow`) manifest right after it is created.
- `trivy.yml` builds the Dockerfile locally (never pushed) on a pull request that touches the
  Dockerfile or either of the two workflows above, so a change to the build gets a scan before it
  reaches `dev`.

Each scan runs twice:

1. A full report, every severity, uploaded as SARIF to the repository's **Security** tab
   (`Security` > `Code scanning`). This is informational: nothing in it fails the build.
2. A gate restricted to `CRITICAL` findings with a known fix (`ignore-unfixed: true`). Only this
   second run can fail the job.

:::info[The gate starts narrow on purpose]
Only fixable CRITICAL findings fail CI today. A finding with no available fix would fail every
run forever with nothing anyone could do about it, so it is reported but not gated. Widening the
gate to HIGH, or dropping `ignore-unfixed`, is a deliberate follow-up once the current baseline of
findings is known and triaged, not something to do by just editing the `severity` input.
:::

## Docker smoke test (non-root image)

`docker-smoke.yml` runs on a pull request that touches the Dockerfile, `entrypoint.sh`, `nginx.conf`,
the backend's dependencies, the PDF renderer or the Helm chart. It builds the image (never pushed),
starts it with Postgres, Redis and a fresh volume on `/data` the way `docker-compose.yml` does, and
fails if:

- any process in the container runs as root, or the container's user is not uid `10001`;
- `/api/health` or the frontend on port 80 does not answer;
- a PDF does not render through the image's own `render-pdf.js`, once with the default settings and
  once with `CHROMIUM_SANDBOX=on` under `seccomp=unconfined`, the setting the docs give for the
  Chromium sandbox. A notice on the run says whether the default settings used the sandbox.

A second job renders the Helm chart and checks the api and worker pods keep `runAsNonRoot`, uid
`10001`, `allowPrivilegeEscalation: false` and every capability dropped.

## Upgrade test

`upgrade-test.yml` proves that an instance on the previous stable release upgrades cleanly to the
candidate. `docker-publish.yml` calls it for every tag, and its `merge` job, which creates the tag
anyone can pull, needs it: a red upgrade test publishes nothing. It also runs on a pull request that
touches it, and by hand (`workflow_dispatch`, with an optional `previous` release).

The previous release is the newest published GitHub release that is neither a draft nor a
pre-release, other than the candidate; a beta or rc is measured against it too. With no such release,
or no image for it on ghcr.io, the job fails and says so. Each of its three shards:

1. boots the previous release's published image with `--network host`, Postgres, Redis and a named
   volume on `/data`, waits for `/api/health`, signs up an account through its API and records the
   row count of every table;
2. stops it, keeping the database and the volume;
3. creates a container from the image built from the commit under test on the same database and
   volume, after the documented `chown` when the previous image ran as root;
4. starts it (its migrations run at boot), waits for `/api/health`, signs in with the account from
   step 1 and fails if a table present on both sides has fewer rows;
5. restarts the same image with `backend/.env.test`'s settings on port 4000 and runs its third of the
   numbered e2e suite, split in three by a modulo rule on the spec position, with the frontend served from source by
   `npm run start:test` (the image's bundle carries no `data-cy` attributes).

`upgrade-green` aggregates the shards. The `upgrade-logs-shard-N` artifacts hold each container's
logs and the Cypress screenshots.

## Migration safety

`migration-safety.yml` runs on a pull request that adds or changes a migration under
`backend/prisma/migrations/`. It first runs the checker's own tests, then fails if a migration drops
or renames a table, column or type, makes a column `NOT NULL`, changes a column's type, or adds a
`NOT NULL` column without a default: the previous release still runs against that schema during a
rolling deploy. The `migration-contract` label turns the failures into warnings for a planned
contract step. See [Database migrations](./database-migrations.md).

## API latency

`api-latency.yml` measures p50, p95 and p99 of every API route with k6 on a stack local to the
runner, comments the comparison on pull requests labelled `perf` or touching `backend/`, and keeps a
nightly history plotted on the [API latency](/api-latency) page. It never fails on a regression and
never runs in the merge queue. See [API latency tracking](./api-latency.md).

## Load profile

`load-profile.yml` runs the load-test scenario with a few virtual users on a stack local to the
runner and records a CPU profile of the backend over the load window, on pull requests labelled
`load-profile` or touching `e2e/load/`, and by hand. A crossed k6 threshold is a warning, never a
failure, and it never runs in the merge queue. See [Load profile](./load-profile.md).

## Lighthouse CI on the frontend

`lighthouse.yml` audits the sign-in page and the logged-in screens with [`@lhci/cli`](https://github.com/GoogleChrome/lighthouse-ci).
It brings up the same stack as the Cypress job (Postgres, Redis, the backend, the built frontend),
seeds a test account with a company, a client, a quote and an invoice through the API
(`.github/lighthouse/seed.sh`), audits `/auth/sign-in` signed out, then signs in with a Puppeteer
script (`.github/lighthouse/login.cjs`) and audits:

- `/dashboard`
- `/documents/invoice` and `/documents/quote` (the lists)
- `/documents/invoice/new` (the form for a new invoice)
- `/documents/invoice/:id` (a draft invoice, which is the invoice editor) and `/documents/quote/:id`
- `/settings/company`

It runs on every pull request into `dev` or `main` that touches `frontend/`, `backend/` or the
Lighthouse files, and by hand: open the Actions tab, pick **Lighthouse CI** and use **Run workflow**
on the branch you want to measure. It does not run in the merge queue.

The Performance, Accessibility, Best Practices and SEO scores, with the final URL of each page, go to
the run summary and, on a pull request, to a single comment updated in place. The full reports are the
`lighthouse-report` artifact.

:::info[A redirect fails the job]
Every audited page must end on the path that was requested. A redirect to the sign-in page would
still get a score, so the job fails instead of reporting it.
:::

Accessibility is gated: a score below 100 on any audited page fails the job, and the summary lists
the failing audits per page. Performance, Best Practices and SEO stay informative. See
[UI Conventions](./ui-conventions.md#accessibility-checks) for the axe checks that catch the same
problems earlier, on every pull request.
