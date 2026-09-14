# Known limitations

GetFullPage prioritises capture correctness, guaranteed cleanup, memory safety, privacy, and minimal
permissions. The following are known, limitations for the current release.

## Capture

- **Layout‑viewport width only.** v1 captures the page at the layout‑viewport width. Content that
  overflows horizontally beyond the viewport is not tiled left‑to‑right (this would multiply memory
  and complexity). Horizontal tiling is a candidate for a future release behind a setting.
- **Infinite scroll is bounded.** Pages that keep growing are captured up to the configured maximum
  height / slice count and the result is clearly **labelled as truncated**. GetFullPage never loops
  indefinitely.
- **Primary iframe capture.** Full-page capture follows a large, visible primary iframe on a
  non-scrolling host page. The result contains the embedded page, without the surrounding host UI.
  It supports up to eight frame levels. Small embeds, offscreen or clipped frames, rotated frames,
  and multiple independently scrolling panes are not combined into one expanded host-page image.
  In those cases, open the embedded content in its own tab where possible.
- **Restricted frames / DRM / protected surfaces.** Optional site access cannot override Chrome's
  restrictions on protected documents, DRM video, or inaccessible sandboxed content. If a frame
  remains inaccessible after permission is granted, use Visible area or open it separately.
- **Restricted pages.** Browser system pages (`chrome://`, `edge://`, `about:`), extension pages,
  view‑source, and the browser stores cannot be injected into and fail with a friendly message.
- **`file://` pages** require the browser’s “Allow access to file URLs” to be enabled for the
  extension; otherwise capture fails with an actionable message.
- **Substantial mid‑capture mutation / navigation** aborts the capture and restores the page rather
  than presenting a partial image as complete.

## Huge images

- **Single‑canvas bound + optional downscale.** The composited master image is bounded to a safe
  canvas size and the memory ceiling. If a page is so large that it cannot fit, the image is
  **downscaled** and the applied scale is shown (never silent). PDF export renders **page‑by‑page**
  and does not require a single giant canvas.
- Full internal tiling of the master representation (to avoid any downscale on extreme pages) is
  designed for but not yet enabled by default.

## Editor (P1)

- Annotation, crop, and rotate are included.
- Local capture **history** is behind the `enableHistory` flag.

## Mobile capture

- Device emulation is not included. The extension does not request or use `debugger` permission.

## Platform

- **Chromium is the fully verified target** (see the automated e2e capture test). Firefox and Safari
  share the same capture/editor/export code through typed adapters; validate `activeTab` capture,
  clipboard, downloads, and background/memory behaviour on those platforms before release.
- Auto‑download requires the optional `downloads` permission; if it is denied, GetFullPage falls back
  to opening the preview so you can still save manually.

## Smart PDF page breaks

- Smart breaks analyse per‑row content near each page boundary to avoid cutting text lines. For
  extremely tall images that exceed the row‑scoring canvas limit, GetFullPage falls back to fixed
  page breaks.
