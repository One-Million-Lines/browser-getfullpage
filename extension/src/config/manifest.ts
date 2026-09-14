import {
  GECKO_ID,
  MINIMUM_CHROME_VERSION,
  MINIMUM_FIREFOX_VERSION,
  PRODUCT,
  RELEASE_VERSION,
  type BuildTarget,
} from './product';

/**
 * Generates the Manifest V3 document per build target.
 *
 * Permission strategy (spec §6): only `activeTab`, `scripting`, and `storage`
 * are required. `downloads` is optional and requested at runtime when the user
 * enables auto-download or a Downloads subfolder. No host_permissions, no
 * static content scripts or `tabs`. HTTP(S) host access is optional and requested
 * only for embedded content that cannot be accessed with activeTab.
 */

export interface ManifestReport {
  target: BuildTarget;
  version: string;
  permissions: string[];
  optionalPermissions: string[];
  hostPermissions: string[];
  optionalHostPermissions: string[];
  rationale: Record<string, string>;
}

const ICONS = {
  '16': 'icons/icon-16.png',
  '32': 'icons/icon-32.png',
  '48': 'icons/icon-48.png',
  '128': 'icons/icon-128.png',
};

/** Minimum required permissions that map 1:1 to implemented functionality. */
const REQUIRED_PERMISSIONS = ['activeTab', 'scripting', 'storage'];

/** `offscreen` is Chromium-only and required to composite off the service worker. */
const CHROMIUM_PERMISSIONS = [...REQUIRED_PERMISSIONS, 'offscreen'];

/** Optional, requested at runtime only when a feature needs them. */
const OPTIONAL_PERMISSIONS = ['downloads'];

const PERMISSION_RATIONALE: Record<string, string> = {
  activeTab:
    'Temporarily access and capture only the tab on which the user explicitly invokes GetFullPage. No permanent access to every site.',
  scripting:
    'Inject the capture controller and temporary CSS after the user gesture. Used only on the active tab; no static all-URLs content script.',
  storage: 'Save local preferences and transient capture metadata. Local only; never synced or transmitted.',
  offscreen:
    'Chromium only: composite captured slices with canvas access off the service worker, which cannot use the DOM and may be terminated.',
  optional_host_permissions:
    'Optional HTTP(S) site access, requested only after detecting inaccessible embedded content. No install-time host access.',
  downloads:
    'Optional. Requested at runtime only when the user enables auto-download or a Downloads subfolder. Manual export uses a user-gesture download and needs no permission.',
};

export function buildManifest(target: BuildTarget = 'chrome'): Record<string, unknown> {
  const isFirefox = target === 'firefox';
  const permissions = isFirefox ? REQUIRED_PERMISSIONS : CHROMIUM_PERMISSIONS;
  const optionalPermissions = OPTIONAL_PERMISSIONS;

  const manifest: Record<string, unknown> = {
    manifest_version: 3,
    name: '__MSG_extName__',
    short_name: '__MSG_extShortName__',
    version: RELEASE_VERSION,
    default_locale: 'en',
    description: '__MSG_extDesc__',
    homepage_url: PRODUCT.homepage,
    icons: ICONS,
    permissions,
    optional_permissions: optionalPermissions,
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    action: {
      default_title: '__MSG_actionTitle__',
      default_icon: ICONS,
      default_popup: 'popup/popup.html',
    },
    options_ui: {
      page: 'options/options.html',
      open_in_tab: true,
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'",
    },
    web_accessible_resources: [
      {
        resources: ['preview/preview.html', 'popup/popup.html', 'icons/*'],
        matches: ['<all_urls>'],
      },
    ],
    commands: {
      'capture-full-page': {
        suggested_key: { default: 'Alt+Shift+P', mac: 'Command+Shift+P' },
        description: '__MSG_cmdCaptureFullPage__',
      },
      'capture-viewport': {
        description: '__MSG_cmdCaptureViewport__',
      },
    },
  };

  if (isFirefox) {
    // Firefox MV3 uses an event page (with DOM) rather than a service worker.
    manifest.background = { scripts: ['service-worker.js'], type: 'module' };
    manifest.browser_specific_settings = {
      gecko: { id: GECKO_ID, strict_min_version: MINIMUM_FIREFOX_VERSION },
    };
  } else {
    manifest.minimum_chrome_version = MINIMUM_CHROME_VERSION;
    manifest.background = { service_worker: 'service-worker.js', type: 'module' };
  }

  return manifest;
}

export function manifestReport(target: BuildTarget = 'chrome'): ManifestReport {
  const m = buildManifest(target) as Record<string, string[]>;
  return {
    target,
    version: RELEASE_VERSION,
    permissions: m.permissions,
    optionalPermissions: m.optional_permissions,
    hostPermissions: [],
    optionalHostPermissions: m.optional_host_permissions,
    rationale: PERMISSION_RATIONALE,
  };
}
