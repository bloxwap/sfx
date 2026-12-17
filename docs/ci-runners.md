# Self-hosted CI runners

GitHub Actions runs a 6-workflow layout (`tests.yml`, `docs.yml`,
`publish_npm.yml`, `security-pr.yml`, `security-nightly.yml`, and
`security-weekly.yml`) on Apple Silicon Mac minis labeled
`[self-hosted, macOS, ARM64]` in runner group JWS, with exactly one permanent
exception: job `publish` in `.github/workflows/publish_npm.yml` runs on
GitHub-hosted `ubuntu-24.04`. All other jobs — including both parallel Stage 1
release jobs (`security` and `prepare`) — stay on the minis.

On the minis, workflows must not call `apt`, `sudo`, `xvfb-run`, or
`playwright install --with-deps`. Inline scripts are POSIX / BSD-portable and
write scratch files under `$RUNNER_TEMP`. `actions/setup-python` cannot install
on these minis (`/Users/runner` is not writable); this repository does not need Python.

## npm trusted publishing exception

[npm trusted publishing requires GitHub-hosted runners](https://docs.npmjs.com/trusted-publishers/).
`.github/workflows/publish_npm.yml` uses a parallel `[security, prepare] -> publish`
pipeline:

- **Stage 1 (`security` ‖ `prepare` on `[self-hosted, macOS, ARM64]`):**
  `security` runs the org release scan while `prepare` validates the release tag
  and npm idempotency, installs root tooling and `@bloxwap/sfx` dependencies (`--filter './' --filter '@bloxwap/sfx' --ignore-scripts`),
  builds once, runs lint, typecheck, unit tests, and bundle-size verification in
  parallel, packs the tarball once (`npm pack --ignore-scripts`), computes its
  SHA-256 digest, and uploads the `npm-package` artifact (`compression-level: 0`,
  `retention-days: 1`).
- **Stage 2 (`publish` on `ubuntu-24.04`, `needs: [security, prepare]`):**
  Uses Node 24's bundled `npm` (`>= 11.5.1`, no `npm install -g` bootstrap),
  `package-manager-cache: false`, `id-token: write`, and `environment: npm-release`
  (with required reviewers configured). It downloads the `npm-package` tarball,
  verifies the OIDC environment and tarball SHA-256 digest, and runs
  `npm publish ./npm-package/*.tgz --access public --tag "$NPM_TAG" --provenance --ignore-scripts`.

Keep the npm Trusted Publisher bound to organization `bloxwap`, repository
`sfx`, workflow filename `publish_npm.yml`, and environment `npm-release`.
`@bloxwap/sfx@0.6.0` already published this way with SLSA provenance, and the
transitional `NPM_TOKEN` fallback has been removed. Token-only registry
commands still require separate credentials.

## Labels

Register each machine with the GitHub Actions runner app and keep these labels:

| Label | Why |
| --- | --- |
| `self-hosted` | Required by GitHub for non-hosted runners |
| `macOS` | OS label the workflows select on |
| `ARM64` | Apple Silicon only |

Do not add extra required labels to the workflows. Extra machine labels (for
example `macOS-15`) are fine.

## Required tools

Install these on the Mac before the runner accepts jobs. Workflows will not
`brew install` or use `sudo`.

| Tool | Used for |
| --- | --- |
| GitHub Actions runner (`actions/runner`) | Job execution. Keep it current; Node 24 actions need a recent runner. |
| Xcode Command Line Tools | `git`, `curl`, `clang` / `python3` for native addons such as `node-web-audio-api` |
| bash | Default GitHub Actions shell on macOS |
| CoreAudio | Native audio backend for local Chromium and WebKit runs. Built in; no PulseAudio required. |
| Homebrew `gnu-tar` (`gtar` on `PATH`) | `actions/upload-pages-artifact` calls `gtar` on macOS because BSD `tar` has no `--hard-dereference` |
| `gh` | GitHub CLI, preinstalled on the minis |
| `gpg` (Homebrew `gnupg`) | Preinstalled on the minis |

The Documentation **build** job looks for `gtar` and, if needed, prepends
`$(brew --prefix gnu-tar)/bin` to `PATH` when it uploads the Pages artifact
(`main` only; pull requests still build and validate the static export via
`check-export.ts` without uploading). It does not install the formula.

Node.js 24 and npm are installed per job by `actions/setup-node` with
`package-manager-cache: false`, and Bun 1.4.2 is installed by `oven-sh/setup-bun`
(with `no-cache: true` on release `prepare`). Do not add `cache: npm` or an
`actions/cache` upload for runner-local caches (`~/.npm`, `~/.bun`,
`~/Library/Caches/ms-playwright`) on the Mac minis.

## Optional tools

| Tool | When |
| --- | --- |
| Homebrew | Already needed for `gnu-tar`. Not used to install packages from workflows. |
| Playwright browsers (`~/Library/Caches/ms-playwright`) | Used for manual local `bun run test:browser` runs; not installed or executed in PR/post-deploy CI workflows. |

Do not install PulseAudio just to satisfy CI. Chromium and WebKit on macOS use
CoreAudio.

## Audio

Playwright covers Chromium and WebKit only for local manual browser verification
(`bun run test:browser`). Core Web Audio synthesis and rendering of every recipe
are verified automatically in `tests.yml` via `node-web-audio-api` and `happy-dom`
with 100% coverage thresholds.

## Repository settings

- Allow self-hosted runners for this repository (and the `github-pages`
  environment, if environment-level runner groups are restricted). Machines are
  in runner group JWS, running as macOS user `admin`.
- OIDC stays in use for Codecov (inline in `tests.yml` `test` on `push: main`),
  GitHub Pages (`docs.yml` `deploy`), and npm Trusted Publishing (`publish_npm.yml`
  `publish`). The runner must be allowed to request ID tokens for those jobs.
- `tests.yml` temporarily hosts a lightweight parallel `audit` job with display
  name `npm audit (runtime + tooling)` (running `bun audit --audit-level=high`
  and the zero-runtime-dependencies check without `setup-node` or `bun install`)
  until the `main` branch ruleset drops it in favor of `security-pr.yml`.
- Configure required reviewers for the `npm-release` environment. Merely naming
  the environment in YAML does not enable approval protection.
- Keep the npm Trusted Publisher above configured; the publish workflow no longer uses a token fallback.
- First-time contributors to this repository need approval to run workflows
  from fork pull requests (`first_time_contributors`).

## Local rehearsal

```sh
bun install --frozen-lockfile
bun run build
bun run test
bun run coverage
bunx playwright install chromium webkit
bun run test:browser
```
