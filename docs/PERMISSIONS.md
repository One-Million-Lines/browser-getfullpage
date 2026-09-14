# Permission audit

GetFullPage requests the smallest permission set that maps 1:1 to implemented functionality. A
machine‑readable version is emitted to `dist*/build-report.json` on every build.

## Required (all platforms)

| Permission | Why it is required | Privacy boundary |
|---|---|---|
| `activeTab` | Access and capture **only** the tab the user explicitly invokes GetFullPage on (toolbar click or shortcut). | No permanent access to any site; granted per‑invocation. |
| `scripting` | Inject the capture controller and temporary CSS on the active tab **after** the user gesture. | Used only on the active tab; there is no static `<all_urls>` content script. |
| `storage` | Persist local settings and transient capture metadata. | `storage.local` only — never `storage.sync`, never transmitted. |

## Required (Chromium only)

| Permission | Why it is required | Privacy boundary |
|---|---|---|
| `offscreen` | Composite captured slices with canvas access **off** the service worker, which has no DOM and can be terminated. | Local processing only; the offscreen document loads no remote code. Firefox/Safari do not use or declare this. |

## Optional (requested at runtime)

| Permission | When it is requested | Why |
|---|---|---|
| `downloads` | Only when the user enables **auto‑download** or sets a **Downloads subfolder** in Settings. | Needed to write to a chosen subfolder / save without opening the preview. Manual export from the preview uses a normal user‑gesture download and needs no permission. |

| HTTP(S) site access | Only after detecting inaccessible primary iframe content and the user clicks Allow. | Scroll the embedded page and capture its complete content. Revocable in Settings. |

## Explicitly NOT requested

`debugger`, `tabs`, required host permissions, `history`, `webRequest`, `cookies`,
`identity`, `unlimitedStorage`, `nativeMessaging`, and `clipboardWrite`.

- Clipboard copy uses the modern async Clipboard API from a direct user gesture; if the platform
  rejects image writes, the UI falls back to downloading a PNG. No clipboard permission is declared.
- The active tab’s URL/title is obtained during the user gesture via `activeTab` — the `tabs`
  permission is not needed for this.
- Optional HTTP(S) host patterns are declared in `optional_host_permissions`; declaration does
  not grant access or add an installation prompt. When the primary iframe cannot be reached,
  an extension dialog explains the request. Its Allow button calls `permissions.request()` directly
  from the user gesture, requesting only the iframe's host when its URL is available.
- Opaque frame addresses may require optional HTTP(S) access. Declining captures the visible area.
  Granted access is retained by Chrome and can be removed under **Embedded page access** in Settings.
- Same-origin frames that are already accessible require no extra permission. Scripts are injected
  only during an explicit capture; frame discovery reads geometry and exchanges random frame tokens.

## Content Security Policy

`extension_pages: "script-src 'self'; object-src 'self'"` — only bundled first‑party scripts run. No
`eval`, no remotely hosted code, no remote fonts.
