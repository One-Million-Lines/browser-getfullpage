import { ext } from '@/platform/browser';

export interface FrameBounds { x: number; y: number; width: number; height: number; viewportWidth: number; viewportHeight: number }
interface Probe { src: string; bounds: FrameBounds }
interface FrameLink { frameId: number; token: string; bounds: FrameBounds }
export interface FrameTarget { frameId: number; documentId?: string; chain: FrameLink[] }
export interface FrameDiscovery { target: FrameTarget; origins?: string[] }

/** Serialized by scripting.executeScript: keep this function self-contained. */
export async function inspectFrame(action: 'inspect' | 'resolve' | 'bounds', token: string): Promise<Probe | string | null> {
  type State = { el: HTMLIFrameElement; child?: string; listener: (e: MessageEvent) => void; timer: ReturnType<typeof setTimeout> };
  const w = window as Window & { __gfpFrames?: Record<string, State> };
  const states = w.__gfpFrames ??= {};
  if (action === 'resolve') {
    // postMessage delivery follows the announcement injection's task.
    await new Promise(r => setTimeout(r, 50));
    const state = states[token];
    if (!state) return null;
    removeEventListener('message', state.listener);
    return state.child ?? null;
  }
  const bounds = (el: HTMLIFrameElement): FrameBounds | null => {
    const r = el.getBoundingClientRect();
    const sx = r.width / el.offsetWidth, sy = r.height / el.offsetHeight;
    const x = r.left + el.clientLeft * sx, y = r.top + el.clientTop * sy;
    const width = el.clientWidth * sx, height = el.clientHeight * sy;
    if (!el.isConnected || width < 1 || height < 1 || x < -1 || y < -1 || x + width > innerWidth + 1 || y + height > innerHeight + 1) return null;
    // A clipped frame cannot expose all its rows by scrolling its own document.
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p), pr = p.getBoundingClientRect();
      if (/(hidden|clip|auto|scroll)/.test(s.overflowY) && (y < pr.top - 1 || y + height > pr.bottom + 1)) return null;
    }
    return { x, y, width, height, viewportWidth: innerWidth, viewportHeight: innerHeight };
  };
  if (action === 'bounds') {
    const state = states[token];
    const b = state && bounds(state.el);
    return b ? { src: state.el.src, bounds: b } : null;
  }
  // Ordinary long documents should keep their surrounding page content.
  const de = document.documentElement;
  if (de.scrollHeight > innerHeight + 4 && !/(hidden|clip)/.test(getComputedStyle(de).overflowY) &&
      (!document.body || !/(hidden|clip)/.test(getComputedStyle(document.body).overflowY))) return null;
  const frames: HTMLIFrameElement[] = [];
  const visit = (root: Document | ShadowRoot) => {
    for (const el of root.querySelectorAll('*')) {
      if (el instanceof HTMLIFrameElement) frames.push(el);
      if (el.shadowRoot) visit(el.shadowRoot);
    }
  };
  visit(document);
  const candidates = frames.map(el => ({ el, b: bounds(el) })).filter(({ el, b }) => {
    if (!b || b.width < innerWidth * .3 || b.height < innerHeight * .3 || b.width * b.height < innerWidth * innerHeight * .2) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const hit = el.getRootNode() as Document | ShadowRoot;
    return hit.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === el;
  }).sort((a, b) => b.b!.width * b.b!.height - a.b!.width * a.b!.height);
  const candidate = candidates[0];
  if (!candidate) return null;
  const listener = (e: MessageEvent) => {
    if (e.source === candidate.el.contentWindow && e.data?.gfpProbe === token && typeof e.data.child === 'string') {
      states[token].child = e.data.child;
    }
  };
  addEventListener('message', listener);
  const timer = setTimeout(() => { removeEventListener('message', listener); delete states[token]; }, 10 * 60 * 1000);
  states[token] = { el: candidate.el, listener, timer };
  return { src: candidate.el.src || location.href, bounds: candidate.b! };
}

export function permissionOrigin(src: string): string[] {
  try {
    const u = new URL(src);
    if (u.protocol === 'http:' || u.protocol === 'https:') return [`${u.protocol}//${u.hostname}/*`];
    if (u.protocol === 'blob:') return permissionOrigin(u.origin);
  } catch { /* opaque or unavailable frame origin */ }
  return ['http://*/*', 'https://*/*'];
}

export async function discoverFrame(tabId: number): Promise<FrameDiscovery> {
  const target: FrameTarget = { frameId: 0, chain: [] };
  try {
    for (let depth = 0; depth < 8; depth++) {
      const token = crypto.randomUUID();
      const [inspection] = await ext.scripting.executeScript({ target: { tabId, frameIds: [target.frameId] }, func: inspectFrame, args: ['inspect', token] });
      const probe = inspection?.result as Probe | null;
      if (!probe) return { target };
      target.chain.push({ frameId: target.frameId, token, bounds: probe.bounds });
      // Only scripts that Chrome authorizes execute; no host access is granted by
      // declaring optional origins. A random handshake maps the actual WindowProxy
      // to a Chrome frame ID, including about:blank/srcdoc and redirected frames.
      const frames = await ext.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (challenge: string) => {
          const child = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('-');
          if (window !== window.parent) window.parent.postMessage({ gfpProbe: challenge, child }, '*');
          return child;
        }, args: [token],
      });
      const [resolved] = await ext.scripting.executeScript({ target: { tabId, frameIds: [target.frameId] }, func: inspectFrame, args: ['resolve', token] });
      const frame = frames.find(f => f.result === resolved?.result);
      if (!frame) return { target, origins: permissionOrigin(probe.src) };
      target.frameId = frame.frameId;
      target.documentId = frame.documentId;
    }
    throw new Error('Embedded content is nested too deeply to capture.');
  } catch (error) {
    await releaseFrameProbe(tabId, target);
    throw error;
  }
}

export async function frameCrop(tabId: number, target: FrameTarget): Promise<FrameBounds | undefined> {
  let crop: FrameBounds | undefined;
  let sx = 1, sy = 1;
  for (const link of target.chain) {
    const [result] = await ext.scripting.executeScript({ target: { tabId, frameIds: [link.frameId] }, func: inspectFrame, args: ['bounds', link.token] });
    const b = (result?.result as Probe | null)?.bounds;
    if (!b || Math.abs(b.width - link.bounds.width) > 1 || Math.abs(b.height - link.bounds.height) > 1 ||
        Math.abs(b.x - link.bounds.x) > 1 || Math.abs(b.y - link.bounds.y) > 1 ||
        b.viewportWidth !== link.bounds.viewportWidth || b.viewportHeight !== link.bounds.viewportHeight) throw new Error('The embedded page moved or resized during capture. Please retry.');
    if (!crop) crop = { ...b };
    else {
      sx = crop.width / b.viewportWidth; sy = crop.height / b.viewportHeight;
      crop = { ...crop, x: crop.x + b.x * sx, y: crop.y + b.y * sy, width: b.width * sx, height: b.height * sy };
    }
  }
  return crop;
}

export async function releaseFrameProbe(tabId: number, target: FrameTarget): Promise<void> {
  for (const link of target.chain) {
    await ext.scripting.executeScript({ target: { tabId, frameIds: [link.frameId] }, func: (token: string) => {
      const w = window as Window & { __gfpFrames?: Record<string, { listener: (e: MessageEvent) => void; timer: number }> };
      const state = w.__gfpFrames?.[token];
      if (state) { removeEventListener('message', state.listener); clearTimeout(state.timer); delete w.__gfpFrames![token]; }
    }, args: [link.token] }).catch(() => undefined);
  }
}

/** Isolate the iframe's pixels from host-page overlays for one shot. The short
 * watchdog restores styles even if the background worker disappears mid-shot. */
export async function maskFrameHosts(tabId: number, target: FrameTarget, hide: boolean): Promise<void> {
  for (const link of target.chain) {
    await ext.scripting.executeScript({ target: { tabId, frameIds: [link.frameId] }, func: async (token: string, hidden: boolean) => {
      type Mask = { restore: () => void };
      const w = window as Window & {
        __gfpFrames?: Record<string, { el: HTMLIFrameElement }>;
        __gfpMasks?: Record<string, Mask>;
      };
      w.__gfpMasks?.[token]?.restore();
      const el = w.__gfpFrames?.[token]?.el;
      if (!hidden || !el) return;
      const changed: { el: HTMLElement; value: string; priority: string; originalStyle: string | null; maskedStyle: string | null }[] = [];
      let child: Element | null = el;
      while (child) {
        const parent: ParentNode | null = child.parentNode;
        if (parent && 'children' in parent) {
          for (const sibling of parent.children) {
            if (sibling === child || !(sibling instanceof HTMLElement) || /^(SCRIPT|STYLE|LINK|HEAD)$/.test(sibling.tagName)) continue;
            const item = { el: sibling, value: sibling.style.getPropertyValue('visibility'), priority: sibling.style.getPropertyPriority('visibility'), originalStyle: sibling.getAttribute('style'), maskedStyle: null as string | null };
            sibling.style.setProperty('visibility', 'hidden', 'important');
            item.maskedStyle = sibling.getAttribute('style');
            changed.push(item);
          }
        }
        child = child.parentElement ?? (parent instanceof ShadowRoot ? parent.host : null);
      }
      const restore = () => {
        clearTimeout(timer);
        for (const item of changed) {
          if (item.el.getAttribute('style') === item.maskedStyle) {
            if (item.originalStyle === null) item.el.removeAttribute('style');
            else item.el.setAttribute('style', item.originalStyle);
          } else {
            // Preserve unrelated style changes made by the site during the shot.
            if (item.value) item.el.style.setProperty('visibility', item.value, item.priority);
            else item.el.style.removeProperty('visibility');
          }
        }
        delete w.__gfpMasks?.[token];
      };
      const timer = setTimeout(restore, 8000);
      (w.__gfpMasks ??= {})[token] = { restore };
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, args: [link.token, hide] });
  }
}
