# Fix: navy status bar and gesture bar on the installed PWA

Date: 2026-12-06
Status: **done**. Bars confirmed dark on device after a reinstall (2026-12-07).
The splash change was reverted at the owner's request; see step 2.

## Problem statement

On a Pixel 11 running the installed PWA, the Android status bar (top) and the
gesture-nav bar (bottom) are solid navy blue. They clash with the near-black app
and look like stray app chrome.

## Diagnosis

The navy is `#000080`, the app's theme color, set in two places:

- `frontend/app/root.tsx`: `<meta name="theme-color" content="#000080">`
- `frontend/public/manifest.json`: `"theme_color": "#000080"`

In `display: standalone`, Android paints the system bars in the theme color.
The app didn't render them, and the 2026-07-27 safe-area fix didn't cause them.
That fix pads `.app-panel` in `colors.bg`, which is why there's a thin dark strip
between the keypad and the bottom bar.

## Approach

Make the system bars match the app shell by setting the theme color to `colors.bg`
(`#0d0d0d`):

1. `root.tsx`: the meta tag reads `colors.bg` from `utils/win95.ts` instead of a
   hardcoded hex. Chrome picks this up on the next page load.
2. `manifest.json`: `theme_color` → `#0d0d0d`. **Reverted 2026-12-07:** the owner
   prefers the teal splash, so `background_color` is back to `#008080`.
   `theme_color` alone controls the bars. Originally: the splash `background_color`
   also changes from teal `#008080` → `#0d0d0d`, so launch doesn't flash teal
   before the dark app appears.

Note: installed PWAs (WebAPKs) pick up manifest changes only when Chrome
re-checks the manifest, which can take up to about a day. The meta tag applies
right away, so the status bar should change after a reload either way. To force
an update, uninstall and reinstall.

## Files affected

- `frontend/app/root.tsx`
- `frontend/public/manifest.json`

## Acceptance criteria

- [x] Pixel PWA: status bar and gesture bar are near-black, not navy.
- [x] ~~Launch splash is dark, not teal.~~ Dropped: splash stays teal.
- [ ] `npm test`, `npm run typecheck`, `npm run build` pass.
