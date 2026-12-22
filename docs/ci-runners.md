# CI runners and workflows

GitHub Actions uses a 9-workflow layout:

- `tests.yml` (unit tests, 100% coverage gate, lint, typecheck, bundle size, benchmark, entry points, zero-runtime-deps, pack dry-run)
- `browsers.yml` (Chromium + WebKit Playwright audio tests and static docs preview smoke tests)
- `docs.yml` (static Next.js / Fumadocs export and GitHub Pages deploy)
- `docs-smoke.yml` (post-deploy live smoke tests against `https://bloxwap.github.io/sfx/`)
- `publish_npm.yml` (release security scan + clean GitHub-hosted build/pack + npm OIDC trusted publish)
- `security.yml` (`npm audit (runtime + tooling)` required status check: `bun audit` + zero-runtime-deps check)
- `security-pr.yml`, `security-nightly.yml`, `security-weekly.yml` (Bloxwap org reusable security workflows)

Trusted same-repo runs of `tests.yml`, `browsers.yml`, `docs-smoke.yml`, and the org security workflows run on Apple Silicon Mac minis labeled `[self-hosted, macOS, ARM64]` in runner group JWS. GitHub-hosted runners are used for:

- **`publish_npm.yml` (`prepare` and `publish` on `ubuntu-24.04`):** ephemeral clean builds with `--ignore-scripts` and npm OIDC trusted publishing (`--provenance`).
- **`docs.yml` (`build` and `deploy` on `ubuntu-24.04`):** free on public repos with native GNU tar and 1 Gbps Pages uploads.
- **`security.yml` (`audit` on `ubuntu-24.04`):** stateless lockfile audit (`bun audit`) and zero-runtime-dependencies check without `bun install`.
- **Fork pull requests:** `tests.yml` routes fork PRs to ephemeral `ubuntu-24.04`, and `security-pr.yml`, `security-nightly.yml`, and `security-weekly.yml` route fork PRs to ephemeral `macos-15` (ARM64) so untrusted fork code never touches self-hosted runners and never skips required checks. `browsers.yml` skips fork PRs to keep fork code off self-hosted runners.

On the minis, workflows must not call `apt`, `sudo`, `xvfb-run`, or `playwright install --with-deps`. Inline scripts are POSIX / BSD-portable and write scratch files under `$RUNNER_TEMP`. `actions/setup-python` cannot install on these minis (`/Users/runner` is not writable); this repository does not need Python.

## npm trusted publishing

[npm trusted publishing requires GitHub-hosted runners](https://docs.npmjs.com/trusted-publishers/).
`.github/workflows/publish_npm.yml` uses a parallel `[security, prepare] -> publish` pipeline:

- **Stage 1 (`security` on `[self-hosted, macOS, ARM64]` ‖ `prepare` on ephemeral `ubuntu-24.04`):**
  `security` runs the org release scan while `prepare` validates that the event/ref matches `refs/tags/v<version>` (for both `release` and `workflow_dispatch`) and that `HEAD` is an ancestor of `origin/main`, checks npm idempotency, installs dependencies cleanly (`bun install --frozen-lockfile --ignore-scripts`, no preserved `node_modules`), verifies zero runtime dependencies, runs build, coverage, lint, typecheck, and bundle-size checks, packs the tarball (`npm pack --workspace @bloxwap/sfx --ignore-scripts`), computes its SHA-256 digest, and uploads `sfx-npm-package` (`compression-level: 0`, `retention-days: 1`).
- **Stage 2 (`publish` on `ubuntu-24.04`, `needs: [prepare, security]`):**
  Uses Node 24's bundled `npm` (`>= 11.5.1`), `package-manager-cache: false`, `id-token: write`, and `environment: npm-release`. It downloads `sfx-npm-package`, verifies the SHA-256 digest, and runs `npm publish "./package/$TARBALL" --access public --tag "$NPM_TAG" --provenance --ignore-scripts`.

Keep the npm Trusted Publisher bound to organization `bloxwap`, repository `sfx`, workflow filename `publish_npm.yml`, and environment `npm-release`.

## Labels

Register each self-hosted machine with the GitHub Actions runner app and keep these labels:

| Label | Why |
| --- | --- |
| `self-hosted` | Required by GitHub for non-hosted runners |
| `macOS` | OS label the workflows select on |
| `ARM64` | Apple Silicon only |

Do not add extra required labels to the workflows. Extra machine labels (for example `macOS-15`) are fine.

## Required tools on self-hosted runners

Install these on the Mac before the runner accepts jobs. Workflows will not `brew install` or use `sudo`.

| Tool | Used for |
| --- | --- |
| GitHub Actions runner (`actions/runner`) | Job execution. Keep it current; Node 24 actions need a recent runner. |
| Xcode Command Line Tools | `git`, `curl`, `clang` for native tooling |
| bash | Default GitHub Actions shell on macOS |
| CoreAudio | Native audio backend for Chromium and WebKit Playwright runs. Built in; no PulseAudio required. |
| `gh` | GitHub CLI, preinstalled on the minis |
| `gpg` (Homebrew `gnupg`) | Preinstalled on the minis |

Node.js 24 and npm are installed per job by `actions/setup-node` with `package-manager-cache: false`, and Bun 1.4.4 is installed by `oven-sh/setup-bun` with `no-cache: true`. Do not add `cache: npm` or an `actions/cache` upload for runner-local caches (`~/.npm`, `~/.bun`, `~/Library/Caches/ms-playwright`) on the Mac minis.

## Repository settings

- Allow self-hosted runners for this repository in runner group JWS.
- OIDC is used for GitHub Pages (`docs.yml` `deploy`) and npm Trusted Publishing (`publish_npm.yml` `publish`).
- The `main` branch ruleset requires `test` (from `tests.yml`) and `npm audit (runtime + tooling)` (from `security.yml`).
- Configure required reviewers and `v*` tag deployment policies on the `npm-release` environment in GitHub Settings. Naming the environment in YAML alone does not enable approval protection.
- Keep the npm Trusted Publisher above configured; the publish workflow uses OIDC with no `NPM_TOKEN` fallback.
- First-time contributors to this repository need approval to run workflows from fork pull requests (`first_time_contributors`).

## Local rehearsal

```sh
bun install --frozen-lockfile
bun run build
bun run test
bun run coverage
bunx playwright install chromium webkit
bun run test:browser
```
