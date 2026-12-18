# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.5.2] - 2026-12-18

### Fixed
- Synchronize the dependency lockfile for reproducible builds.

## [2.5.1] - 2026-12-18

### Changed
- Updated build and test dependencies: TypeScript 7.x, Vite 8.x, Vitest 5.x, Playwright 1.66.x, esbuild, fflate, jsdom, `@types/chrome`.

## [2.5.0] - 2026-09-30
### Added
- Added page-url at the bottom
- Improved sharing feedback

## [2.4.0] - 2026-09-14

### Fixed
- Full-page captures of growing pages now preserve completed slice positions and append new captures, preventing skipped strips when content loads at the bottom.
- Wait for bottom-of-page loading and layout changes, re-read scroll coordinates immediately before capture, and repair unexpected forward jumps with bounded retries.
- Limit output height to captured rows; slice and growth limits no longer leave a blank tail. Reject unexpected gaps during stitching instead of exporting unpainted strips.

### Added
- **Annotate → Date & time**: choose a small top or bottom band with the saved capture date/time and local timezone. The band adds space outside the screenshot, can be moved or removed without stacking, and is included in PNG, JPEG, PDF, and clipboard exports.
- Capture start time is retained through background compositing, so the timestamp represents when the screenshot was taken.

## [2.3.0] - 2026-09-14

### Added
- Full-page capture of primary embedded pages, including Stripo's about:blank email previews, using frame-aware scroll-and-stitch and cropping to the embedded content.
- On-demand optional site access for inaccessible iframes, with an explanation, a visible-area fallback, and a Settings control to revoke access. Required install-time permissions are unchanged; no debugger permission is used.
- A local welcome page opened on first installation, with pinning instructions and emphasis on privacy, fully open-source code, and included annotation tools. Available again from Settings.

### Fixed
- Visible-area capture preserves the current scroll position instead of scrolling to the top.
- Capture ports are bound to the target tab and frame; embedded content is restored after capture or cancellation.

## [2.2.7] - 2026-09-14

### Removed
- **`debugger` permission and CDP capture path removed**. The
  `Emulation.setDeviceMetricsOverride` approach did not reliably capture
  content inside iframes and complex SPA layouts. All full-page captures now
  use the improved scroll-and-stitch approach (with the shadow-DOM-aware
  `detectScrollRoot` probe introduced in 2.2.4). A dedicated solution for
  iframe screenshots will be added in a future release.



### Fixed
- **Capture overlay never appears in screenshots**: for the CDP path, the
  content-script overlay ("Preparing capture…") is now hidden and a paint flush
  is awaited *before* Chrome DevTools Protocol takes the screenshot, so the
  overlay can never appear in the captured image. The scroll-and-stitch path
  already handled this correctly via `beforeShot`/`afterShot`.
- **CDP shadow DOM height detection**: `cdpFullCapture` now uses
  `Runtime.evaluate` to inject a recursive shadow-root traversal into the page
  and measure the true maximum scroll height. This fixes pages (Angular SPA,
  Web Components) where the primary scroll container lives inside a shadow root
  and is invisible to the content script's `querySelectorAll`. The correct
  full height is then used for `Emulation.setDeviceMetricsOverride`.

### Changed
- **Zoom bar hidden by default**: the "Fit width / Fit page / − 75% + 100%"
  zoom bar no longer appears immediately after a screenshot is taken. A new
  **Zoom** button in the toolbar toggles it on/off on demand.
- **Extension version in Settings**: `v2.2.6` (or current build version) is
  now shown in the Settings page footer next to the privacy tagline.



### Added
- **CDP full-page capture** (`debugger` permission, Chromium only): full-page
  screenshots now use Chrome DevTools Protocol to temporarily expand the viewport
  to the full content height before capturing, then restore it. This correctly
  captures pages that previously produced only a viewport-height image, including:
  - Pages with `overflow:hidden` body and a scrollable child container (Angular/React SPAs)
  - Email preview pages where the content lives inside an `<iframe>` with a
    fixed pixel height (e.g. Stripo, BeeFree, Mailchimp templates)
  - Any layout where `height:100vh` / `height:100%` elements expand to reveal all
    content when the viewport is taller than the screen
  The scroll-and-stitch fallback is retained for Firefox and when CDP is unavailable.

### Changed
- **Preview toolbar buttons** now show only the format abbreviation and icon
  — "PNG", "JPEG", "PDF" instead of "Download PNG" / "Export PDF". All three
  export buttons use the download arrow icon for visual consistency. Hover
  tooltips retain the full descriptive label.



### Fixed
- **Scroll root detection — robustness overhaul**: `detectScrollRoot` now uses an
  actual scroll probe (attempt to move `window.scrollY` by 1 px and verify the
  result) on top of the CSS `overflow` check. This catches layouts where `overflow`
  is permissive but the window still cannot scroll — e.g. Angular/React apps that
  position a full-screen scrollable container using `position:fixed` or
  `position:absolute` while the document root reports a non-zero scroll extent.
- **Scroll container selection**: the element-search fallback now ranks candidates
  by scroll extent (`scrollHeight − clientHeight`) rather than visible area, so the
  deepest content container is preferred. The minimum viewport-width threshold was
  also reduced from 50 % to 30 % to correctly detect narrower centred layouts.

### Added
- **Infinite-scroll protection**: when scrolling to the bottom of the page triggers
  new content loads (e.g. social feeds, dashboards), the capture loop now limits
  plan extensions to **20** before forcibly stopping. Each time new content is
  detected, a **1.5 s** extra settle delay is inserted so that newly injected images
  have time to decode before the next screenshot slice is taken.

## [2.2.3] - 2026-09-14

### Fixed
- **Full-page screenshot on app-style layouts**: pages where `<html>` or `<body>`
  has `overflow: hidden` (common in React/Vue SPAs and rich web apps like email
  builders) now correctly scroll a child element as the scroll root instead of
  attempting — and silently failing — to scroll the document viewport.
  Previously, both "Full page screenshot" and "Visible area" modes produced
  only a viewport-height image on such pages. The fix improves `detectScrollRoot`
  to check whether the document viewport can actually be scrolled before treating
  it as the scroll root; if `overflow: hidden` or `overflow: clip` is set on
  `<html>` or `<body>`, the detection falls through to find the correct scrollable
  child container.
