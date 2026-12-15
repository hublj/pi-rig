# Validation guide

This page explains how to reproduce and interpret PiRig's validation gates. It is not a status report. A passing command or workflow is evidence only for the exact commit, runner, inputs, and credentials that produced it; do not infer that the current branch is green from this document.

## Protected `main` validation contract

The repository's `main` branch protection must require pull requests and require status checks to pass with **Require branches to be up to date before merging** enabled (`required_status_checks.strict: true`). This strict latest-main requirement prevents a PR from merging on a newer base than the integration state validated by CI.

The required checks are exactly the seven normal pull-request gates:

- `Production dependency audit`
- `quality`
- `windows-state-migration`
- `packaging-smoke (ubuntu-22.04, linux, x64)`
- `packaging-smoke (windows-2022, win, x64)`

This fork publishes Linux and Windows packages only. The release workflow builds
Linux on native runners (`arm64` on `ubuntu-24.04-arm`, `x64` on `ubuntu-22.04`)
and always publishes both architectures; no signing secrets are needed. CI keeps
the Windows smoke and local-QA legs, and the macOS packaging jobs plus the
macOS end-to-end job were removed: a macOS package cannot be installed without a
paid signing identity, so no iteration should wait on a macOS runner. `quality`
stays on `ubuntu-latest` because it is the coverage gate, not a packaging target.

Do not require `local-qa-package`: it is manual local QA, runs only through `workflow_dispatch`, and is intentionally excluded from pull-request validation.

`Production dependency audit` uses the workflow job name reported by GitHub: it runs the exception-aware `npm run audit:production` evaluator against the exact PR head, and the release workflow runs the same evaluator against its validated immutable SHA before any package or publication job. Branch protection uses that reported name, not the internal `production-audit` YAML key. The scheduled [dependency-audit workflow](../.github/workflows/audit.yml) remains for advisories disclosed after merge.

GitHub merge queues are not available to this public repository while it is owned by a personal account. Consequently, `merge_group` or a required merge queue cannot enforce this policy here; strict up-to-date branch protection is the supported latest-main control. If the repository moves to an organization, merge-queue support should be designed and tested separately before enabling it.

An authorized maintainer can verify the active legacy branch protection and exact required-context set with:

```sh
gh api repos/hublj/pi-rig/branches/main/protection \
  --jq '{strict: .required_status_checks.strict, contexts: .required_status_checks.contexts, reviews: .required_pull_request_reviews}'
```

## Sources of truth

| Concern | Authoritative definition |
|---|---|
| Pull-request, `main`, and manual CI | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) |
| Tagged public releases | [`.github/workflows/release.yml`](../.github/workflows/release.yml) |
| Scheduled production-dependency audit | [`.github/workflows/audit.yml`](../.github/workflows/audit.yml) |
| Aggregate commands and toolchain policy | [`package.json`](../package.json) and [`.nvmrc`](../.nvmrc) |
| Resolved dependency graph | [`package-lock.json`](../package-lock.json) |
| Dependency-install lifecycle | [`package.json`](../package.json) and [`install-app-deps.mjs`](../scripts/release/install-app-deps.mjs) |
| Package and post-package guarantees | [`scripts/release/package.mjs`](../scripts/release/package.mjs), [`verify-package.mjs`](../scripts/release/verify-package.mjs), and [`verify-cross-platform-package.mjs`](../scripts/release/verify-cross-platform-package.mjs) |
| Audit policy and accepted risk | [`docs/security.md`](security.md), [`audit-production.mjs`](../scripts/release/audit-production.mjs), and [`audit-exceptions.json`](../scripts/release/audit-exceptions.json) |

Read these files at the commit being validated. Job names, test inventory, dependency versions, budgets, and artifact matrices can change; copying their current values into a permanent pass/fail table would create another stale snapshot.

## Reproducible setup

The repository derives its Node and npm policy from checked-in metadata. `package.json#engines`, `package.json#packageManager`, and `.nvmrc` must agree; release entry points reject unsupported, malformed, or prerelease tool versions. With `nvm`, prepare a checkout as follows:

```bash
nvm install
nvm use
npm run toolchain:bootstrap
npm ci
npm run release:preflight:toolchain
```

Run `toolchain:bootstrap` before installing project dependencies. It installs the `packageManager`-pinned npm into the invoked npm's validated global prefix, verifies the exact installed JavaScript CLI with the active Node executable, and publishes the matching shim directory to later GitHub Actions steps. This is necessary because the npm bundled by `actions/setup-node` can be older than the repository's npm floor.

`npm ci` runs the shared `postinstall` entry point. That entry point installs Electron's platform runtime synchronously before asking Electron Builder to rebuild native dependencies, so parallel test workers do not race Electron's lazy downloader. Installing with `--ignore-scripts` intentionally skips both operations; follow the recovery sequence in the [source setup instructions](../README.md#run-from-source) before running or packaging the application.

Do not hard-code the current Node, npm, or Electron version in validation notes. Record the values observed for the tested commit instead.

## Pull-request and branch CI

The [CI workflow](../.github/workflows/ci.yml) runs on pull requests, pushes to `main`, and manual dispatch. Each Node job bootstraps the repository npm before `npm ci` and executes the toolchain-only release preflight after installation.

| Job | When it runs | What a pass establishes |
|---|---|---|
| `Production dependency audit` | Pull request, `main`, manual dispatch | The exception-aware production dependency audit passes for the exact checked-out commit. |
| `quality` | Pull request, `main`, manual dispatch | Vendored harness-patch verification; TypeScript checks; configured lint and format checks; the coverage suite and thresholds; production bundle creation; bundle-size budgets; coverage artifact upload. |
| `windows-state-migration` | Pull request, `main`, manual dispatch | The state migration suite passes on a real `windows-2022` runner, including the production-platform fresh-install, migration, restart, and update path. Simulating `platform: 'win32'` on another OS is useful unit coverage but is not a substitute for this job. |
| `packaging-smoke` | Pull requests only | Native Linux x64 and Windows x64 runners can build unpacked application directories. Both verify the ASAR layout and exact native-unpack allowlist, then launch the packaged app with isolated user data and require its renderer startup marker. These are unsigned smoke builds, not public installers. |
| `local-qa-package` | Manual dispatch only | Native Linux and Windows runners create and verify installable local-QA artifacts, then upload the configured artifact set. These artifacts are not represented as signed public releases. |

Expected skips are part of this design:

- `local-qa-package` is expected to be skipped on pull requests and pushes to `main`.
- `packaging-smoke` is expected to be skipped on pushes to `main` and manual dispatches because its condition is pull-request-only.

`windows-state-migration` is required for every CI trigger listed above; a skip is not expected.

A green PR packaging matrix does not prove Developer ID signing, Apple notarization/stapling, Gatekeeper acceptance, Authenticode identity, installer integrity, or the complete public artifact matrix. Those belong to the release workflow.

## Local aggregate commands

Use focused tests while developing, then choose the aggregate that matches the claim you need to make. The command definitions in [`package.json`](../package.json) remain authoritative.

| Command | Scope |
|---|---|
| `npm run release:verify:package` | Toolchain preflight, vendored harness-patch verification, typecheck, configured code checks, coverage tests, production bundle, and bundle-size gate. It does not create an installer or run Electron E2E. |
| `npm run release:verify:package:win` | The Windows local aggregate: the same preflight, patch, typecheck, check, bundle, and size gates, but it runs `test:windows` instead of the Unix-oriented coverage suite. |
| `npm run test:windows` | The Windows-supported suite from the `windows-state-migration` CI job: desktop-state migration, Windows Git resolution, and the Windows Git executable cases in `process-utils`. |
| `npm run vendor:verify-patches` | Verifies the installed vendored harness patch contracts against their pinned artifact metadata. |
| `npm run test:e2e:hermetic` | Runs Electron E2E against the existing bundle. Run `npm run build` after source changes first. |
| `node scripts/release/smoke-packaged-app.mjs --platform PLATFORM --arch ARCH` | Launches the unpacked Linux or Windows app with isolated user data and requires its renderer startup marker. Use the matching native runner and an existing unpacked package. |
| `npm run release:verify` | The package-verification aggregate above plus the hermetic Electron E2E suite. |
| `npm run test:e2e` | Builds the application, then runs the hermetic Electron E2E suite. |
| `npm run audit:production` | Fetches npm's production audit report and applies the repository's high/critical advisory and exception policy. Network access is required. |
| `npm run package:mac:local-qa` | Local macOS only, never in CI: runs `release:verify`, including the hermetic Electron E2E suite, creates unsigned/unnotarized DMG and ZIP artifacts, and applies macOS post-package checks in QA mode. |
| `npm run package:linux:local-qa` | On Linux, runs the package-verification aggregate, creates the configured Linux artifacts, and verifies their runtime layout in QA mode. |
| `npm run package:win:local-qa` | On Windows, runs `release:verify:package:win`, creates the configured Windows artifacts, and verifies their runtime layout in QA mode. |

The full coverage suite is the Linux `quality` gate. The repository's Windows development path runs `test:windows`, matching the native `windows-state-migration` CI job; a green Windows package command must not be described as proof that the Unix-only suites ran locally.

Packaging is native: run each platform command on its matching operating system and architecture. The public `package:mac`, `package:linux`, and `package:win` commands use distribution mode; macOS and Windows distribution checks require their external signing configuration. A successful local-QA command must not be described as a public trust check.

## Local pre-commit gate

The repository tracks a local git hook at [`.githooks/pre-commit`](../.githooks/pre-commit). Enable it once per checkout:

```sh
git config core.hooksPath .githooks
```

Every commit that stages anything outside `docs/` or `*.md` runs `npm run typecheck`, `npm run check` and `npx vitest run tests/frontend` before git records the commit, and aborts the commit if any of them fails. Docs-only commits skip the gate. This is the fast local floor: it is not a substitute for the `quality` CI job, which still runs the full coverage suite on Linux. The Windows-only `npm test` run has pre-existing platform failures outside `tests/frontend` (filesystem and POSIX-git cases owned by the Linux gate), which is why the hook scopes its suite to `tests/frontend`. Do not bypass the gate with `--no-verify` for code changes.

## Dependency audit policy

The [dependency-audit workflow](../.github/workflows/audit.yml) runs weekly and on manual dispatch. It uses the repository toolchain and executes `npm run audit:production` against the production dependency graph. This scheduled job supplies advisory coverage for vendored package forms that Dependabot cannot parse.

The pull-request `Production dependency audit` job and the scheduled audit both run the live registry-backed evaluator. The ordinary release-script tests also validate the exception file and its expiry rules. Record the exact audit run and checked-out commit when making a dependency-advisory claim.

The project gate and raw npm output answer different questions:

- `npm audit --omit=dev` is the underlying registry report for the production lock graph. Its output and exit status are diagnostic and can change as the advisory database changes.
- `npm run audit:production` parses that report and fails on every unaccepted **high** or **critical** advisory.
- [`audit-exceptions.json`](../scripts/release/audit-exceptions.json) can accept an exact advisory/package pair only with a reason and expiry. The gate also fails expired exceptions and stale exceptions that no longer match the report.
- The ordinary release-script tests check exception structure and expiry, so an elapsed acceptance is visible in PR CI as well as in the weekly audit.

A passing audit therefore does not mean the production graph carries no known advisory: the gate also passes while an advisory is accepted in [`audit-exceptions.json`](../scripts/release/audit-exceptions.json) with a reason and an unexpired date. Never restate a passing gate as "zero vulnerabilities". Read that file for the accepted-risk position at the commit under review, and treat adding or extending an exception as a security-sensitive change governed by the [dependency pinning and supply-chain policy](security.md#dependency-pinning-and-supply-chain).

## Public release validation

The fixed step-by-step release procedure lives in [releasing.md](releasing.md); this section describes what the workflow enforces.

The [release workflow](../.github/workflows/release.yml) runs for a semantic-version tag or a manual request naming an existing tag. It first verifies that the tag matches both package manifests and resolves to a commit on `main`; downstream jobs check out the resulting immutable commit SHA.

| Release job | Responsibility |
|---|---|
| `validate` | Enforce the repository toolchain, validate tag/package versions and `main` ancestry, and expose the exact release SHA. |
| `Production dependency audit` | Apply the exception-aware production dependency audit to that immutable SHA before any package job. |
| `quality` | Run `release:verify:package` for that SHA. |
| `package-linux` | Always build both Linux architectures on native runners (`arm64` + `x64`): AppImage, deb, rpm, pacman and the updater feeds, then run the packaged-app launch smoke. No signing secrets required. |
| `package-windows` | When explicitly enabled, build either Authenticode-signed public packages or unsigned beta packages. Signed mode requires signing secrets and the configured signer subject and/or thumbprint. |
| `release-packages` | Reject failed prerequisites, collect the enabled platform artifacts, generate checksums, attest provenance, and publish or resume the GitHub Release with write permission scoped to this final job. |

Native release jobs pass `--skip-verify` only after the same immutable SHA has passed the upstream quality job. That flag skips a duplicate pre-package test aggregate; it does not skip bundle creation or the platform-specific post-package verification.

This fork publishes Linux and Windows packages only; macOS packaging is not part of the release workflow. Linux always builds both architectures and needs no repository configuration. Signed Windows packaging is conditional on repository configuration and secrets. If neither signed nor unsigned Windows release mode is enabled, `package-windows` is expected to be skipped and the aggregate release gate explicitly accepts that skip; the release then contains only the Linux packages. Within an enabled Windows job, the signed and unsigned build steps are mutually exclusive, so one of them is normally skipped.

An explicitly enabled unsigned Windows beta is not trust-ready and must be labelled as such. Ordinary PR smoke packages and manual local-QA artifacts do not replace any credentialed release check.

## Local kernel checks

These three commands validate the seam between the app and the installed kernels (`omp.exe`, `pi.exe`). They need the kernels on the machine, so they are not wired into CI gates; run them locally before and after a kernel upgrade.

| Command | Checks | Cost |
|---|---|---|
| `npm run preflight:harness` | executable, version, the CLI flags each adapter builds, RPC handshake, and a real extension load through the kernel's extension API | no model calls |
| `npm run record:frames` | the RPC frame vocabulary against `tests/fixtures/rpc-vocabulary.json`; add `--prompt "..." --model <provider/id>` to record a real turn, `--update` to refresh the baseline | no model calls without `--prompt` |
| `npm run diagnose:sessions` | classifies recent failed turns from both kernels by seam (gateway, credentials, quota, model catalog, protocol, startup, transport) | read-only |

`npm test` asserts that the recorded vocabulary still carries the frame types the shell renders a turn from, so a refreshed baseline that loses one of them fails before it reaches the UI.

## Recording evidence

Keep point-in-time results in the PR, release notes, or another commit-addressed record rather than updating this guide with a new "current status". Record at least:

- the full commit SHA and whether the worktree was clean;
- the workflow run URL or exact commands and exit status;
- runner image or local OS/architecture, plus observed Node and npm versions;
- workflow inputs and which conditional jobs or steps were skipped;
- the audit exception file used for dependency-audit claims;
- artifact names and checksums, and whether each artifact was unsigned, signed, notarized, stapled, or provenance-attested;
- any failure, rerun, accepted limitation, or manual observation needed to interpret the result.

Use test counts only inside that commit-addressed evidence. The durable claim is that the checked-in aggregate completed successfully, not that this guide remembers how many tests happened to exist at some earlier date.
