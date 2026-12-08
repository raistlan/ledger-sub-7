# Fix: PWA system bars match the gray app chrome

Date: 2026-12-08
Status: **done in code**, awaiting on-device check.

## Problem statement

On the installed PWA (Pixel), the status bar strip above the header and the
gesture-bar strip below the keypad are near-black (`colors.bg`, `#0d0d0d`). The
header and keypad next to them are gray (`colors.surface`, `#1c1c1c`), so the
bars read as dark bands instead of part of the app. Follows
`2026-12-06-fix-pwa-system-bar-color.md`, which made them `colors.bg`.

## Approach

Two things paint those strips; both move to `colors.surface`:

1. **Theme color**: Android paints the system bars in it. `root.tsx` meta
   `theme-color` → `colors.surface`; `manifest.json` `theme_color` → `#1c1c1c`.
   The splash `background_color` stays teal.
2. **Safe-area padding**: `.app-panel` pads by `env(safe-area-inset-*)` and that
   padding shows the panel background. `root.tsx` sets the panel background to
   `colors.surface`. Every route paints its own `colors.bg` over the content
   area, so only the inset strips change.

Installed WebAPKs pick up manifest changes lazily; the meta tag applies on the
next load. Reinstall to force it.

## Files affected

- `frontend/app/root.tsx`
- `frontend/public/manifest.json`

## Acceptance criteria

- [ ] Pixel PWA: status bar and gesture bar are the same gray as the header and keypad.
- [x] `npm test`, `npm run typecheck`, `npm run build` pass.
