import {
  SCROLL_STABILISE_TIMEOUT_MS,
  INFINITE_SCROLL_SETTLE_MS,
  STABILISE_POLL_MS,
} from '@/shared/constants';
import { getScrollPos, setScrollPos, measure, type ScrollRoot } from './measure';

const raf = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 16);
  });

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Scroll to a Y position and wait until the position stabilises (spec §5.3):
 * request scroll, wait two animation frames, then poll until the scroll offset
 * stops changing or a timeout elapses. Returns the actual position reached.
 */
export async function scrollToStable(
  root: ScrollRoot,
  targetY: number,
  settleMs: number,
  targetX = 0,
  waitForGrowth = true,
): Promise<{ x: number; y: number }> {
  const before = measure(root);
  setScrollPos(root, targetX, targetY);
  await raf();
  await raf();

  const initial = measure(root);
  const nearBottom = targetY + before.viewportHeight >= before.docHeight - 4 || getScrollPos(root).y + initial.viewportHeight >= initial.docHeight - 4;
  const minimumWait = waitForGrowth && nearBottom ? Math.max(settleMs, INFINITE_SCROLL_SETTLE_MS) : settleMs;
  const start = Date.now();
  let last = { y: getScrollPos(root).y, height: initial.docHeight };
  let stableSince = start;
  for (;;) {
    await delay(STABILISE_POLL_MS);
    const now = { y: getScrollPos(root).y, height: measure(root).docHeight };
    if (Math.abs(now.y - last.y) >= 1 || now.height !== last.height) stableSince = Date.now();
    last = now;
    const elapsed = Date.now() - start;
    if (elapsed >= minimumWait && Date.now() - stableSince >= 120) break;
    if (elapsed >= minimumWait + SCROLL_STABILISE_TIMEOUT_MS) break;
  }
  return getScrollPos(root);
}
