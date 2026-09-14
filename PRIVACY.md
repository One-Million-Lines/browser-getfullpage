# Privacy Policy — GetFullPage

_Last updated: 14 September 2026_

GetFullPage is designed so that **your screenshots and the pages you capture never leave your
device**. This is a hard architectural guarantee, not just a promise.

## What GetFullPage does

- Captures the currently active tab **only when you explicitly invoke it** (toolbar click or keyboard
  shortcut), using the browser’s `activeTab` mechanism.
- Scrolls the page, captures each viewport, and stitches the frames into one image **locally**.
- Lets you preview, crop, rotate, copy, and export the result as PNG, JPEG, or PDF — **locally**.

## What GetFullPage stores

- **Settings** (format, filename template, PDF defaults, engine limits, etc.) in the browser’s
  **local** extension storage (`storage.local`). Settings are never synced to a cloud or transmitted.
- **Transient capture data** (the slices of the capture in progress and the finished image) in an
  extension‑owned **IndexedDB** database. This data exists only for the current capture and is
  deleted after you export or close the preview, and on next startup if an interrupted capture is
  detected.

## What GetFullPage never does

- **No screenshot uploads.** Capturing and editing happen locally. If you explicitly submit
  feedback, the feedback text, category, extension version, and timestamp are sent to our feedback
  service. Screenshots are not attached. No remote code is loaded.
- **No accounts, no cloud, no sync, no share links.**
- **No analytics, telemetry, crash reporting, or advertising.**
- **No reading of page content.** GetFullPage inspects only the layout/style/geometry it needs to
  scroll and capture (dimensions, scroll position, and which elements are fixed/sticky). It does not
  read form values, cookies, local storage, DOM text, or network traffic.
- **No host access at installation.** Embedded content may need optional site access during a
  capture. We explain and request it only when needed. Chrome retains accepted site permissions
  until you revoke them in GetFullPage Settings or browser settings. No `debugger`, `tabs`,
  `history`, `webRequest`, or `cookies` permissions are requested.

## Permissions

| Permission | Required? | Why |
|---|---|---|
| `activeTab` | Yes | Access and capture only the tab you invoke it on. No permanent access to sites. |
| `scripting` | Yes | Inject the capture controller and temporary CSS on the active tab after your click. |
| `storage` | Yes | Save local settings and transient capture metadata. Local only. |
| `offscreen` | Chromium only | Composite the image with canvas access off the service worker. |
| `downloads` | Optional | Requested at runtime **only** if you enable auto‑download or a Downloads subfolder. Manual export uses a normal in‑page download and needs no permission. |

| HTTP(S) site access | Optional | Requested only for inaccessible embedded pages during capture. Limited to the detected site when available; opaque addresses can require broader optional access. Revocable in Settings. |

## Data retention & deletion

- Settings persist until you change them or click **Reset all settings**.
- Capture pixels are deleted automatically after export/preview close and on the next startup after an
  interrupted session. You can also clear all extension data from your browser’s settings at any time.

## Contact

GetFullPage is developed by One Million Lines (https://onemillionlines.com). Screenshot processing has no backend. Any feedback you choose to send is handled separately from your local captures.
