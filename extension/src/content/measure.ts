/** Scroll-root detection and page measurement (spec §5.2). */

export type ScrollRoot =
  | { kind: 'window'; el: HTMLElement }
  | { kind: 'element'; el: HTMLElement };

function isScrollable(el: Element): boolean {
  const style = getComputedStyle(el);
  const oy = style.overflowY;
  return (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && el.scrollHeight > el.clientHeight + 4;
}

/**
 * Determine the primary scroll root. Prefer the document scrolling element; when
 * the document itself cannot scroll (app-style layouts with an inner scroll
 * container and body overflow:hidden), pick the largest scrollable descendant.
 *
 * Detection strategy (in order):
 * 1. CSS check: overflow:hidden/clip on <html>/<body> makes window.scrollTo() a
 *    no-op even when scrollHeight > clientHeight, so we skip window in that case.
 * 2. Scroll probe: even with permissive overflow styles, some layouts (Angular/
 *    React apps using fixed/absolute overlays) don't actually move window.scrollY.
 *    We verify by attempting a 1-px scroll and reading the result back synchronously.
 * 3. Element search: find the child element with the most scrollable extent whose
 *    visible width covers at least 30% of the viewport.
 */
export function detectScrollRoot(): ScrollRoot {
  const scrollingEl = (document.scrollingElement as HTMLElement) || document.documentElement;
  const docScrollExtent = scrollingEl.scrollHeight - scrollingEl.clientHeight;

  if (docScrollExtent > 4) {
    // Fast CSS pre-check: obvious overflow block.
    const htmlOvY = getComputedStyle(document.documentElement).overflowY;
    const bodyOvY = document.body ? getComputedStyle(document.body).overflowY : 'auto';
    const cssBlocked =
      htmlOvY === 'hidden' || htmlOvY === 'clip' ||
      bodyOvY === 'hidden' || bodyOvY === 'clip';

    if (!cssBlocked) {
      // Probe: browsers update scrollY synchronously after scrollTo(), so this
      // definitively confirms whether the viewport actually scrolls.
      const origY = window.scrollY;
      // Probe up from non-zero positions so we don't overshoot maxScroll.
      const probeY = origY > 0 ? origY - 1 : origY + 1;
      window.scrollTo(0, probeY);
      const probeOk = window.scrollY !== origY;
      window.scrollTo(0, origY);
      if (probeOk) return { kind: 'window', el: scrollingEl };
    }
  }

  // Search for the child element with the greatest scroll extent. Ranked by
  // scrollHeight - clientHeight (scroll depth) so the primary content area is
  // preferred over small sidebars. Width ≥ 30% viewport filters out narrow panels.
  let best: HTMLElement | null = null;
  let bestExtent = 0;
  const all = document.body ? document.body.querySelectorAll<HTMLElement>('*') : [];
  for (const el of all) {
    if (!isScrollable(el)) continue;
    const extent = el.scrollHeight - el.clientHeight;
    if (extent <= 4) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < window.innerWidth * 0.3) continue;
    if (extent > bestExtent) {
      best = el;
      bestExtent = extent;
    }
  }
  if (best) return { kind: 'element', el: best };
  return { kind: 'window', el: scrollingEl };
}

export function getScrollPos(root: ScrollRoot): { x: number; y: number } {
  if (root.kind === 'window') {
    return { x: window.scrollX, y: window.scrollY };
  }
  return { x: root.el.scrollLeft, y: root.el.scrollTop };
}

export function setScrollPos(root: ScrollRoot, x: number, y: number): void {
  if (root.kind === 'window') {
    window.scrollTo(x, y);
  } else {
    root.el.scrollLeft = x;
    root.el.scrollTop = y;
  }
}

export interface Measured {
  docWidth: number;
  docHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
}

const maxOf = (...n: number[]) => Math.max(...n.filter((v) => Number.isFinite(v) && v > 0), 0);

/** Measure document/viewport dimensions using the maximum reliable values. */
export function measure(root: ScrollRoot): Measured {
  const de = document.documentElement;
  const body = document.body;

  const viewportWidth = de.clientWidth || window.innerWidth;
  const viewportHeight = window.innerHeight || de.clientHeight;

  let docWidth: number;
  let docHeight: number;
  if (root.kind === 'element') {
    docWidth = maxOf(root.el.scrollWidth, viewportWidth);
    docHeight = maxOf(root.el.scrollHeight, viewportHeight);
  } else {
    docWidth = maxOf(
      de.scrollWidth,
      de.offsetWidth,
      de.clientWidth,
      body ? body.scrollWidth : 0,
      body ? body.offsetWidth : 0,
      viewportWidth,
    );
    docHeight = maxOf(
      de.scrollHeight,
      de.offsetHeight,
      de.clientHeight,
      body ? body.scrollHeight : 0,
      body ? body.offsetHeight : 0,
      viewportHeight,
    );
  }

  return {
    docWidth,
    docHeight,
    viewportWidth,
    viewportHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}
