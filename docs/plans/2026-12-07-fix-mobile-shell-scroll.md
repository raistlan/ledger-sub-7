# Fix: the whole page scrolls on mobile, taking the header out of view

Date: 2026-12-07
Status: **revised** after the first attempt (`100dvh`) clipped the keypad; awaiting on-device confirmation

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

### Update: `dvh` did not help

The first attempt sized the shell in `100dvh`. On the Pixel PWA, `dvh` reports
the same height as `vh`, so the shell was still too tall. With document scroll
locked, the overflow became clipping instead: the keypad's bottom row
(MEMO, =) sat behind the gesture bar.

From the screenshots: before, the page scrolled about 57dp, and at full scroll
the keypad ended right above the gesture bar. After, the same ~57dp of keypad
was cut off. So the scrollable area, the initial containing block, is exactly
the visible page, while `vh`/`dvh` are ~57dp taller. Chrome counts the area
behind the gesture bar in viewport units but not in the page itself.

## Approach

1. Size the shell with percentage heights from `html`/`body` down
   (`html, body, .app-outer, .app-panel { height: 100% }`), never `vh`/`dvh`.
   `100%` resolves against the initial containing block, the area the page is
   actually shown in. Desktop: `.app-panel` is `min(1080px, 100%)` inside the
   40px-padded border-box `.app-outer`, same result as the old
   `calc(100vh - 80px)`.
2. Lock document scrolling: `html, body { height: 100%; overflow: hidden;
   overscroll-behavior: none; }`. The app never scrolls at document level; every
   scrollable region (entry list, reports, settings) has its own
   `overflow-y: auto`. This is the guarantee that the header can't scroll away,
   even if a height is ever wrong again. Then the worst case is clipping at the
   bottom, not a moving header.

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
- [x] Phone PWA: the keypad's bottom row (MEMO, =) is fully visible above the
      gesture bar.
- [ ] Entry list with many entries still scrolls inside its own area.
- [ ] Reports and settings still scroll their lists.
- [ ] Desktop layout unchanged.
- [ ] `npm test`, `npm run typecheck`, `npm run build`, `npm run lint` pass.
