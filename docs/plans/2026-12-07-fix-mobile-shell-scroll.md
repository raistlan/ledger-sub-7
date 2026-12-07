# Fix: the whole page scrolls on mobile, taking the header out of view

Date: 2026-12-07
Status: **implemented**, awaiting on-device confirmation

## Problem statement

On a phone (installed PWA), the home screen can be dragged up and down even
with no entries, and a document scrollbar appears on the right. Scrolling moves
the whole app shell, so the header (budget %, days left, pip bar) slides up
under the status bar. The header must always stay in view; only the entry list
should scroll.

Reported alongside: the gesture bar at the bottom is still navy. That is a
separate cause, see "Not in scope".

## Diagnosis

The shell is sized in `vh`: `.app-outer { min-height: 100vh }` and
`.app-panel { height: 100vh }` in `frontend/app/app.css`. On mobile, `100vh` is
the *large* viewport height, which can exceed the area actually visible
(system bars, dynamic toolbars). The document is then taller than the screen,
so it scrolls by the difference. Nothing stops the document from scrolling:
`html`/`body` have default `overflow`.

## Approach

1. Size the mobile shell with `100dvh` (the visible viewport height) instead of
   `100vh`. `dvh` is supported by every browser the app targets (Chrome 108+,
   Safari 15.4+), so no fallback.
2. Lock document scrolling: `html, body { height: 100%; overflow: hidden;
   overscroll-behavior: none; }`. The app never scrolls at document level; every
   scrollable region (entry list, reports, settings) has its own
   `overflow-y: auto`. This is the guarantee that the header can't scroll away,
   even if a height is ever wrong again. Then the worst case is clipping at the
   bottom, not a moving header.
3. Desktop `.app-panel` height uses `dvh` too, for consistency (identical to
   `vh` on desktop).

## Not in scope: the navy gesture bar

The bottom bar is exactly `#000080`, the theme color before `e71241e`. Prod
already serves `theme_color: #0d0d0d` in the manifest and the meta tag; the
status bar picked up the meta tag. The installed WebAPK still has the old
manifest. Chrome refreshes it on its own schedule (up to about a day after
launch); uninstalling and reinstalling the PWA applies it now. No code change.

## Files affected

- `frontend/app/app.css`
- `docs/plans/2026-12-07-fix-mobile-shell-scroll.md`

## Acceptance criteria

- [ ] Phone PWA, home with no entries: the page cannot be dragged; no document
      scrollbar; the header stays fully visible.
- [ ] Entry list with many entries still scrolls inside its own area.
- [ ] Reports and settings still scroll their lists.
- [ ] Desktop layout unchanged.
- [ ] `npm test`, `npm run typecheck`, `npm run build`, `npm run lint` pass.
