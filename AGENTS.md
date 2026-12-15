# Repository engineering guidance

## File size

Keep handwritten production files at or below 750 lines when practical. Treat 750 lines as a review threshold, not a reason to create arbitrary wrapper modules or split cohesive logic.

When changing an existing production file above the threshold, avoid increasing its size unless the change cannot be separated without weakening cohesion. Prefer extracting a complete responsibility with a narrow interface, and explain any intentional exception in the pull request.

This threshold does not apply to tests, generated files, vendored code, lockfiles, fixtures, or data assets. Correctness, security boundaries, and maintainable ownership take precedence over line count.

## Cloud Agent environment

Cloud Agents provision this repo with [`.cursor/environment.json`](.cursor/environment.json),
whose `install` step runs [`.cursor/install.sh`](.cursor/install.sh) on Cursor's
default Ubuntu image. That script pins Node via `.nvmrc` (24.15.0) with `nvm`,
installs the Electron/xvfb system libraries, bootstraps the repo-pinned npm, and
runs `npm ci`. Canonical toolchain and check commands live in
[`docs/validation.md`](docs/validation.md); do not restate versions here.

`node`/`npm` come from `nvm`. A harness shell can be shadowed by another `node`
on `PATH`, so select the pinned toolchain before running `node`/`npm` if `node
-v` is not `v24.15.0`:

```
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use >/dev/null
```

PiRig is a GUI Electron app with no background services, so there is nothing to
auto-start. To run the app or the Playwright Electron e2e suite headlessly, wrap
the command with a virtual display:

```
xvfb-run -a npm run dev              # launch the desktop app
xvfb-run -a npm run test:e2e:hermetic # build + hermetic Electron e2e
```

Some xterm/PTY-driven e2e cases in `tests/e2e/app.spec.ts` are timing-sensitive
under headless `xvfb` and can fail where they pass on a macOS machine. This fork
no longer runs that suite in CI (the macOS `hermetic-e2e` job was removed), so run
it locally with `xvfb-run` when you touch the Electron shell.

## pstack

This repository vendors [pstack](https://github.com/cursor/plugins/tree/main/pstack) under `.agents/skills/pstack/` so Cloud Agents can run `/poteto-mode` and the rest of the skill set. Subagents live in `.cursor/agents/`.

All skill delegations inherit the current chat/session model by omitting the
`model` argument. [The delegation rule](.cursor/rules/pstack-models.mdc) applies
across roles. Use `/setup-pstack` only to reset inheritance or record a model
choice the user explicitly requests; do not detect or assign role defaults.

After editing skills or agent instructions, run
`python3 .agents/scripts/audit-model-routing.py --self-test` to check the
[repository routing policy](.agents/scripts/audit-model-routing.py), including
skill references, helpers, and agent prompts.

## Releases

Follow [docs/releasing.md](docs/releasing.md) for every release; these rules are
fixed and not optional:

- A release is cut only by bumping `package.json` and `package-lock.json` to the
  same stable `X.Y.Z`, adding a `CHANGELOG.md` section, committing to `main`, and
  pushing a matching annotated tag `vX.Y.Z`. The pushed tag makes GitHub Actions
  build Linux (x64 + arm64 native runners) and unsigned Windows packages and
  publish the GitHub Release. Never upload local `release/` artifacts as a
  release and never move or reuse a pushed tag; a published Release is never
  overwritten, so changes ship as a new version.
- Published platforms are Linux (arm64 + x64) and Windows (x64 unsigned beta,
  enabled by the `RELEASE_WINDOWS_UNSIGNED_ENABLED` Actions variable). No
  secrets are required. macOS is not published: do not add it back without the
  user buying a paid signing identity, and do not ask the user to buy one.
- The release workflow contract is pinned by `tests/release-scripts.test.ts`.
  Any change to `.github/workflows/release.yml` must update that test and
  `docs/validation.md`; never delete or weaken its assertions to make a release
  pass. `docs/releasing.md` lists known CI flakes and how to handle them.

## Architecture and boundaries

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [documentation index](docs/README.md)
for service ownership, isolation, and localization. Main-process services own
filesystem, subprocess, credential, and project authorization. Keep the sandboxed
preload bridge allowlisted and validate untrusted requests in the main process.
Read [docs/security.md](docs/security.md) before changing those boundaries.

The core architecture is fixed by ADR 0001, 0003, and 0004: four blocks
(`core`, `features`, `adapters`, `ui`), one-way imports, and removable optional
features. Read those ADRs before adding a feature or changing a boundary.
`core` must not import features or adapters; features must not import each
other; UI must not import adapter internals. New optional features need a public
entry, a manifest/registration, tests, and a removal check.

Interface copy comes from `src/lib/locales/english.ts` through `src/lib/i18n.tsx`.
Update the Japanese and Simplified Chinese catalogs with interface changes;
English is the fallback. Do not make translated text the only stable test selector.

## Verification and commits

Use [docs/validation.md](docs/validation.md) for exact toolchain and gate commands.
After selecting Node, run `npm run toolchain:bootstrap` before `npm ci` in a fresh
checkout. Run focused checks for each change and the required aggregate checks
before delivery. Build fresh output before Electron UI verification, and record
commands, revision, and results. Do not report old artifacts as current evidence.

A tracked pre-commit hook lives in `.githooks/pre-commit` (enable it once with
`git config core.hooksPath .githooks`). It runs typecheck, lint and the frontend
test suite on every code commit and is the local floor against regressions. Do
not bypass it with `--no-verify` for code changes; fix the failure instead. Every
bug fix should add a recorded-session replay fixture when the bug came from a
real harness transcript.

Development shares the installed application's user data and single-instance
lock. Follow the isolated development guidance in CONTRIBUTING.md when testing
state changes. Keep author and committer identity on committed work set to the
PiRig maintainer (`hublj <76959015+hublj@users.noreply.github.com>`); verify the
identity on committed work.

## Regression discipline

Shipping a feature must not break behaviour that already worked. Treat this as a
hard requirement, not a preference; a regression that reaches the user costs more
than the feature was worth.

Before changing anything:

- Run the relevant existing checks first and record what passes. Do not claim
  "it worked before" from memory or from an older build.
- Read the code path you are about to touch and name the rules it currently
  enforces, so you know what you must preserve.

While changing:

- Prefer the smallest additive change: a new field, a new branch, a new flag.
  Do not rewrite an existing lifecycle or state predicate to make a new feature
  fit, and do not delete a rule because it is inconvenient for the new case.
- New behaviour must be opt-in through its own marker. Code that has no such
  marker keeps the old rules exactly.

After changing:

- Run the full relevant suite, not only the cases you added. Old tests are a
  contract: editing an existing assertion is a behaviour change and must be
  reported as one, with the old rule named.
- Any change to state reducers, turn lifecycle, session parsing, or transcript
  derivation needs a test pinned to a real recorded transcript or fixture, not
  only synthetic unit cases.
- Verify the built app, not just the test run, when the change is user-visible.

In the delivery message, state: files touched, which existing rule was affected,
the exact commands run, and their real results. If you cannot show that the old
behaviour still holds, the change is not finished.

Repository engineering and security guidance takes precedence over vendored
workflow suggestions. Skills do not authorize changes outside the user's scope.
