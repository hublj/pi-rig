# Harness discovery

PiRig discovers the Pi and OMP harnesses without invoking a shell or evaluating shell startup files. This keeps startup bounded and makes detection independent of whether the user prefers bash, zsh, fish, or no interactive shell at all.

## Resolution order

Each refresh checks, in order:

1. The absolute executable override saved in Harness settings.
2. The harness-specific environment override (`OMP_BINARY` or `PI_BINARY`).
3. Packaged application resources, when that harness can be bundled.
4. Absolute directories in the process `PATH`/`Path` snapshot.
5. Official harness-specific installer locations.
6. Shared system and package-manager locations for npm, Bun, pnpm, mise, Volta, Homebrew, and Linuxbrew. NVM version-manager directories are bounded to 64 entries and sorted by descending version.

Candidates are deduplicated and must be executable. PiRig then runs a bounded `--version` probe with no shell; only an exit-zero candidate is published to the renderer. Its version is the last whitespace-separated token of the output with an optional `<name>/` and `v` prefix dropped (OMP prints `omp/18.12.3`), and a token that does not then start with a digit reports no version. The model catalogs read the CLI version the same way. A broken override therefore falls through to later automatic candidates, but its own missing, permission, spawn, exit, timeout, or output-limit reason is retained for the settings card. If no candidate works, the card reports the configured override's reason when present, otherwise the last probed candidate's reason. Probe stderr is control-character-stripped and byte-capped before it crosses IPC.

The relevant upstream install layouts are documented by [Pi](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/README.md), [OMP](https://github.com/can1357/oh-my-pi), [npm](https://docs.npmjs.com/files/folders.html), [Bun](https://bun.sh/docs/installation), [pnpm](https://pnpm.io/settings/other#globalbindir), [mise](https://mise.jdx.dev/dev-tools/shims.html), and [Volta](https://docs.volta.sh/guide/getting-started).

## Harness layouts

- **OMP.** The native Windows installer writes `%LOCALAPPDATA%\omp\omp.exe`, which is checked explicitly so Refresh works even when the running GUI still has the old `Path` snapshot. On other platforms OMP is found on `Path`, through `PI_INSTALL_DIR`, or through the shared package-manager locations.
- **Pi.** Native `pi` releases are discoverable through `Path` or an explicit override. Official npm installs use a `pi.cmd` shim on Windows; PiRig verifies the fixed `@earendil-works/pi-coding-agent/dist/cli.js` entrypoint beneath the npm prefix, finds a runnable `node.exe`, and launches the entrypoint directly without a command shell. On Linux the native installer's `${XDG_DATA_HOME:-~/.local/share}/pi-node/current/bin` directory is also checked.

OMP does not document a Windows package-manager install, so it has no shim. Community forks or other layouts are not recognized; use the explicit executable override instead.

A Windows app also does not treat an executable inside a WSL distribution as a native Windows path. WSL execution requires an explicit transport, distribution selection, Windows/Linux cwd conversion, and Linux-owned session roots. If PiRig itself runs as a Linux application under WSLg, normal Linux discovery applies.
