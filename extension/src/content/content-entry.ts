import { CAPTURE_PORT, DEFAULT_SETTLE_DELAY_MS } from '@/shared/constants';
import { t } from '@/shared/i18n';
import type {
  BeforeShotArgs,
  ContentEvent,
  ProgressArgs,
  RpcRequest,
  RpcResponse,
  ScrollToArgs,
  ScrollToResult,
} from '@/shared/messages';
import type { FixedHandling, PageMeasurement, SettleDelaySetting } from '@/shared/types';
import { detectScrollRoot, getScrollPos, measure, setScrollPos, type ScrollRoot } from './measure';
import { scrollToStable } from './scroller';
import { collectFixedCandidates, hideRepeatedFixed, restoreFixed, type FixedCandidate } from './fixed';
import { freezePage, unfreezePage } from './freeze';
import { destroyOverlay, hideOverlay, setProgress, showOverlay, unhideOverlay } from './overlay';

interface PrepareArgs {
  mode?: string;
  freezeAnimations: boolean;
  fixedHandling: FixedHandling;
  settleDelay: SettleDelaySetting;
}

interface Ctx {
  root: ScrollRoot;
  candidates: FixedCandidate[];
  originalX: number;
  originalY: number;
  settleMs: number;
  fixedHandling: FixedHandling;
  active: boolean;
  waitForGrowth: boolean;
}

type WindowWithGuard = Window & { __getfullpageTeardown?: () => void };

function resolveSettle(setting: SettleDelaySetting): number {
  return setting === 'auto' ? DEFAULT_SETTLE_DELAY_MS : setting;
}

/** Resolve after the browser has committed a paint (two rAFs + a task turn). */
function nextPaint(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)));
  });
}

(function main() {
  const w = window as WindowWithGuard;
  // A previous capture may have left a controller; tear it down first.
  try {
    w.__getfullpageTeardown?.();
  } catch {
    /* ignore */
  }

  const port = chrome.runtime.connect({ name: CAPTURE_PORT });
  let ctx: Ctx | null = null;

  const send = (msg: RpcResponse | ContentEvent) => {
    try {
      port.postMessage(msg);
    } catch {
      /* port closed */
    }
  };

  function cleanup(): void {
    if (ctx) {
      restoreFixed(ctx.candidates);
      setScrollPos(ctx.root, ctx.originalX, ctx.originalY);
      ctx.active = false;
    }
    unfreezePage();
    destroyOverlay();
    ctx = null;
  }

  w.__getfullpageTeardown = () => {
    cleanup();
    try {
      port.disconnect();
    } catch {
      /* ignore */
    }
  };

  function prepare(args: PrepareArgs): PageMeasurement {
    freezePage(args.freezeAnimations);
    showOverlay(t('preparingCapture', undefined, 'Preparing capture…'), () => send({ event: 'cancel' }));

    const root: ScrollRoot = args.mode === 'viewport'
      ? { kind: 'window', el: (document.scrollingElement as HTMLElement) || document.documentElement }
      : detectScrollRoot();
    const start = getScrollPos(root);
    const candidates = args.fixedHandling === 'keep-all' ? [] : collectFixedCandidates();
    const m = measure(root);

    ctx = {
      root,
      candidates,
      originalX: start.x,
      originalY: start.y,
      settleMs: resolveSettle(args.settleDelay),
      fixedHandling: args.fixedHandling,
      active: true,
      waitForGrowth: args.mode !== 'viewport',
    };

    return {
      docWidth: m.docWidth,
      docHeight: m.docHeight,
      viewportWidth: m.viewportWidth,
      viewportHeight: m.viewportHeight,
      originalScrollX: start.x,
      originalScrollY: start.y,
      devicePixelRatio: m.devicePixelRatio,
      zoom: 1,
      usesScrollContainer: root.kind === 'element',
      fixedCount: candidates.length,
    };
  }

  function snapshot(): ScrollToResult {
    if (!ctx) throw new Error('not prepared');
    const pos = getScrollPos(ctx.root);
    const m = measure(ctx.root);
    return { actualScrollX: pos.x, actualScrollY: pos.y, ...m };
  }

  async function scrollTo(args: ScrollToArgs): Promise<ScrollToResult> {
    if (!ctx) throw new Error('not prepared');
    await scrollToStable(ctx.root, args.scrollY, ctx.settleMs, args.scrollX, ctx.waitForGrowth);
    return snapshot();
  }

  async function beforeShot(args: BeforeShotArgs): Promise<ScrollToResult> {
    if (!ctx) throw new Error('not prepared');
    if (!args.isFirst && ctx.fixedHandling === 'hide-repeated') {
      hideRepeatedFixed(ctx.candidates, window.innerWidth, window.innerHeight);
    }
    hideOverlay();
    await nextPaint();
    return snapshot();
  }

  function afterShot(): void {
    if (!ctx) return;
    unhideOverlay();
    restoreFixed(ctx.candidates);
  }

  async function dispatch(req: RpcRequest): Promise<unknown> {
    switch (req.cmd) {
      case 'prepare':
        return prepare(req.args as PrepareArgs);
      case 'scrollTo':
        return scrollTo(req.args as ScrollToArgs);
      case 'beforeShot':
        return beforeShot(req.args as BeforeShotArgs);
      case 'afterShot':
        afterShot();
        return {};
      case 'progress': {
        const a = req.args as ProgressArgs;
        setProgress(a.current, a.total, a.message);
        return {};
      }
      case 'cleanup':
        cleanup();
        return {};
      default:
        throw new Error(`unknown command: ${String(req.cmd)}`);
    }
  }

  port.onMessage.addListener((raw: RpcRequest) => {
    void (async () => {
      try {
        const result = await dispatch(raw);
        send({ id: raw.id, ok: true, result });
      } catch (e) {
        send({
          id: raw.id,
          ok: false,
          error: { code: 'INTERNAL', detail: e instanceof Error ? e.message : String(e) },
        });
      }
    })();
  });

  port.onDisconnect.addListener(() => {
    // Service worker restarted or capture ended abnormally: always restore.
    cleanup();
    w.__getfullpageTeardown = undefined;
  });

  send({ event: 'ready' });
})();
