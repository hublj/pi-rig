# Appearance and custom skins

PiRig separates appearance into three layers so a new theme does not turn into
another round of component-by-component styling.

## Layers

1. **Scene** — one optional image drawn by `.app-skin` behind the whole shell.
   `useCustomSkin` reads the persisted absolute path, samples it at 64×64, and
   derives a palette.
2. **Semantic tokens** — `--canvas`, `--sidebar`, `--surface-*`, `--text*`,
   `--border*`, `--accent*`, plus the region tokens `--region-sidebar-bg`,
   `--region-main-bg`, `--region-inspector-bg`, and `--region-titlebar-bg`.
   Components consume these tokens and never read the image directly.
3. **Components** — sidebar, conversation, inspector, title bar, cards, code
   blocks, and settings all inherit the same tokens. The inspector uses a
   same-palette glass layer plus `--app-glass-blur`; it never switches to an
   unrelated black/white theme.

The scene spans all three columns. Transparent regions therefore reveal the
same image, not the window background.

## Native light and dark

Light, dark, and system remain as the **native fallback**. They are used when no
custom image is set, when the image cannot be read, or immediately after the
custom skin is removed. A custom skin owns the palette while active; the theme
picker is still visible so the fallback can be changed without removing the
skin.

## Replacing an image

Choosing an image stores its absolute path in `settings.customSkinPath`, not its
bytes. The renderer reads the just-picked path directly, so the preview and
palette appear before the asynchronous settings write reaches the store (and
survive a restart from the persisted path). The main process watches the
selected file's folder; replacing that same file refreshes the palette
automatically. Keeping the bytes out of state also keeps the settings file
small and avoids stale copies after an image is edited.

A skin must be an absolute path to a PNG, JPEG, WebP, or AVIF file, no larger
than 16 MB, and must decode through Electron's `nativeImage`. The renderer may
read only paths approved by the native picker or by the persisted setting at
boot (`isApprovedCustomSkinPath`), so the bridge is not a general local-image
read primitive.

## Adding a future preset theme

Implement a palette producer with the same `CustomSkinPalette` shape and apply
it through the same token writer. Do not add per-component theme selectors. If a
preset also needs a scene, treat its image path like a custom skin path; the
layout, glass, and transparency rules already apply.
