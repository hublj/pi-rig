# Settings

Settings opens over the workspace as a sectioned page (General, Appearance,
Harness, Providers, Voice, Pets, Browser, Terminal, Privacy, About). A user
opens it, switches sections, and closes it back to the workspace.

## Sub-features

- `settings-open` opens Settings on the `General` section.
- `settings-section` switches to another section by its sidebar button.
- `settings-model-routing` opens `Harness` and proves the `Model routing` group renders.
- `settings-image-generation` proves the `Image generation` group renders and that
  adding a provider preset persists into the settings store.
- `settings-surface-opacity` proves Appearance carries the shared bubble/composer
  transparency slider, that keyboard-driving it to 0 moves `--surface-opacity`
  in the live stylesheet, and that the skin picked through the real approval
  path renders behind the glass.
- `settings-close` closes Settings and returns to the app shell.

## How to get to it (user POV)

- Click the `Settings` button in the sidebar footer.
- The keyboard shortcut `Ctrl+,` (macOS `⌘+,`) also opens Settings.
- Section switches are the buttons named `General`, `Appearance`, `Harness`,
  `Providers`, `Voice`, `Pets`, etc.

## Driving it with pirig-control

Preconditions:

- Doctor is green.

- **Open and tour sections.** Open Settings, then visit Appearance and Harness.
  Run `xvfb-run -a node .cursor/skills/verify-pirig/control.mjs drive settings --out /tmp/pirig-verify/settings`.
  Expected `PROVEN:` lines: `Settings opened -> "General" heading visible`,
  `Settings section "Appearance" -> heading visible`,
  `Settings section "Harness" -> heading visible`,
  `Appearance -> "Surface transparency" heading visible`,
  `Dragging the slider to 0 moved --surface-opacity to 0%`,
  `Workspace captured over the wallpaper at 0% surface opacity`,
  `Harness -> "Model routing" heading visible`,
  `Harness -> "Image generation" heading visible`,
  `Added the SenseNova endpoint -> provider card visible`,
  `Endpoint persisted in the settings store (sensenova)`,
  `Escape closed Settings -> returned to app shell`.
- **Proof.** The run writes `settings-general.png`, `settings-appearance.png`,
  `settings-harness.png`, `settings-surface-opacity.png`,
  `settings-surface-transparent.png`, `welcome-surface-transparent.png`,
  `settings-model-routing.png`, `settings-image-generation.png`,
  and `settings-image-endpoint.png` (plus `.aria.txt`) to the `--out` dir. Appearance
  shows the System/Light/Dark theme control; Harness scrolled to the model-routing
  group shows the main, subsession, and subagent selects, and the image group
  shows the target picker plus one card per configured endpoint. The transparency
  captures pick a skin through the stubbed native dialog (approval and persist still
  run through IPC) and leave a throwaway instance in a clean state afterwards.

## Gotchas

- The Settings section headings collide with other page text; assert the heading
  role (e.g. `heading` name `Pets` exact) rather than any occurrence of the word.
- `Escape` closes Settings via its focus trap. If a section has focus inside a
  text field, `Escape` still closes the page here, but verify the app shell is
  closed by waiting for `.settings-page` to be hidden. The ready app shell can
  remain present while Settings is open, so shell readiness alone does not
  prove that Settings closed.
- Opening Settings from a fresh `HOME` still works; the `Harness` section will
  report no detected harness, which is expected verification state.
