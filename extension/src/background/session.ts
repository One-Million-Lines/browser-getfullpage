import { frameCrop, maskFrameHosts, releaseFrameProbe, type FrameTarget } from './frames';
import { injectFile } from '@/platform/browser';
import { putSlice, setMarker } from '@/platform/idb';
import { decodeBitmap } from '@/capture/canvas';
import { maybeExtendPlan, planCapture, type PlanOptions } from '@/capture/plan';
import { captureVisible } from './capture-visible';
import { PortRpc } from './port-rpc';
import { CaptureError, isCaptureError } from '@/shared/errors';
import { MAX_INFINITE_SCROLL_EXPANSIONS } from '@/shared/constants';
import type {
  BeforeShotArgs,
  ProgressArgs,
  ScrollToArgs,
  ScrollToResult,
} from '@/shared/messages';
import type {
  CaptureMode,
  CaptureProgress,
  CaptureState,
  CaptureTarget,
  CapturePlan,
  PageMeasurement,
  Settings,
} from '@/shared/types';

export interface RunResult {
  captureId: string;
  mode: CaptureMode;
  url: string;
  title: string;
  plan: CapturePlan;
  capturedAt: string;
  measurement: PageMeasurement;
}

export interface SessionDeps {
  target: CaptureTarget;
  title: string;
  mode: CaptureMode;
  settings: Settings;
  onProgress: (p: CaptureProgress) => void;
  frame?: FrameTarget;
}

/**
 * Drives a single capture through the state machine
 * idle → preparing → measuring → capturing → stitching → ready, with cancelled
 * and failed terminal paths and guaranteed cleanup in finally (spec §5.1).
 */
export class CaptureSession {
  readonly captureId: string;
  private state: CaptureState = 'idle';
  private cancelled = false;
  private cancelReason: CaptureError | null = null;
  private rpc: PortRpc | null = null;
  private portResolver: ((port: chrome.runtime.Port) => void) | null = null;
  private portPromise: Promise<chrome.runtime.Port>;

  constructor(private deps: SessionDeps) {
    this.captureId = deps.target.captureId;
    this.portPromise = new Promise((resolve) => (this.portResolver = resolve));
  }

  /** Called by the service worker when the content port connects. */
  attachPort(port: chrome.runtime.Port): void {
    const frame = this.deps.frame;
    if (!this.portResolver || this.cancelled || port.sender?.tab?.id !== this.deps.target.tabId || (port.sender?.frameId ?? 0) !== (frame?.frameId ?? 0) ||
        (frame?.documentId && port.sender?.documentId !== frame.documentId)) {
      port.disconnect();
      return;
    }
    this.portResolver?.(port);
    this.portResolver = null;
  }

  isCancelled = (): boolean => this.cancelled;

  cancel(reason?: CaptureError): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.cancelReason = reason ?? new CaptureError('CANCELLED');
    this.rpc?.dispose();
  }

  private setState(state: CaptureState): void {
    this.state = state;
    this.deps.onProgress({
      captureId: this.captureId,
      state,
      current: 0,
      total: this.plan?.slices.length ?? 0,
    });
  }

  private plan: CapturePlan | null = null;

  async run(): Promise<RunResult> {
    const { target, settings, mode } = this.deps;
    const capturedAt = new Date().toISOString();
    try {
      await setMarker(this.captureId);

      /* ---------------------------- preparing ---------------------------- */
      this.setState('preparing');
      await injectFile(target.tabId, 'content.js', this.deps.frame?.frameId, this.deps.frame?.documentId);
      const port = await this.waitForPort(8000);
      if (this.cancelled) { port.disconnect(); throw this.cancelReason; }
      this.rpc = new PortRpc(port, {
        onEvent: (e) => {
          if (e.event === 'cancel') this.cancel(new CaptureError('CANCELLED'));
        },
        onDisconnect: () => {
          if (this.state !== 'stitching' && this.state !== 'ready') {
            this.cancel(new CaptureError('TAB_CHANGED', 'content disconnected'));
          }
        },
      });

      /* ---------------------------- measuring ---------------------------- */
      this.setState('measuring');
      const measurement = await this.rpc.request<PageMeasurement>('prepare', {
        freezeAnimations: settings.freezeAnimations,
        fixedHandling: settings.fixedHandling,
        settleDelay: settings.settleDelay,
        mode,
      });
      this.throwIfCancelled();

      const planOpts: PlanOptions = {
        maxPageHeightPx: settings.maxPageHeightPx,
        maxSlices: settings.maxSlices,
        mode: mode === 'viewport' ? 'viewport' : 'full',
      };
      this.plan = planCapture(measurement, planOpts);

      /* ---------------------------- capturing ---------------------------- */
      this.setState('capturing');
      let firstDims: { w: number; h: number } | null = null;
      let expansionCount = 0;
      let coveredHeight = 0;

      for (let i = 0; i < this.plan.slices.length; i++) {
        this.throwIfCancelled();
        const slice = this.plan.slices[i];
        const total = this.plan.slices.length;

        let scrolled!: ScrollToResult;
        let nextY = mode === 'viewport' ? measurement.originalScrollY : slice.scrollY;
        for (let attempt = 0; attempt < 3; attempt++) {
          await this.rpc.request<ScrollToResult>('scrollTo', {
            scrollY: nextY,
            scrollX: mode === 'viewport' ? measurement.originalScrollX : 0,
          } satisfies ScrollToArgs);
          this.throwIfCancelled();
          // Read coordinates after settling and hiding fixed elements. Scroll
          // anchoring/lazy layout can move the viewport after the scroll RPC.
          scrolled = await this.rpc.request<ScrollToResult>('beforeShot', {
            index: i, total, isFirst: i === 0,
          } satisfies BeforeShotArgs);
          if (Math.abs(scrolled.viewportHeight - measurement.viewportHeight) > 1 ||
              Math.abs(scrolled.viewportWidth - measurement.viewportWidth) > 1) {
            throw new CaptureError('TAB_CHANGED', 'viewport resized during capture');
          }
          if (mode === 'viewport' || scrolled.actualScrollY <= coveredHeight + .5) break;
          await this.rpc.request('afterShot');
          nextY = Math.max(0, coveredHeight - this.plan.overlapCss);
        }
        if (mode !== 'viewport' && (scrolled.actualScrollY > coveredHeight + .5 ||
            (i > 0 && scrolled.actualScrollY + measurement.viewportHeight <= coveredHeight + .5))) {
          if (!coveredHeight) throw new CaptureError('SCROLL_ROOT_IMMOVABLE');
          this.plan = { ...this.plan, truncated: true, truncationReason: 'Stopped where the page could no longer be captured continuously.' };
          break;
        }

        const crop = this.deps.frame ? await frameCrop(target.tabId, this.deps.frame) : undefined;
        let dataUrl: string;
        try {
          if (this.deps.frame) await maskFrameHosts(target.tabId, this.deps.frame, true);
          dataUrl = await captureVisible(target.windowId, this.isCancelled);
        } finally {
          if (this.deps.frame) await maskFrameHosts(target.tabId, this.deps.frame, false).catch(() => undefined);
          await this.rpc.request('afterShot').catch(() => undefined);
        }
        this.throwIfCancelled();

        if (!firstDims) {
          const bmp = await decodeBitmap(dataUrl);
          firstDims = { w: bmp.width, h: bmp.height };
          bmp.close?.();
        }

        const sourceRect = crop ? {
          x: Math.round(crop.x * firstDims.w / crop.viewportWidth),
          y: Math.round(crop.y * firstDims.h / crop.viewportHeight),
          width: Math.round(crop.width * firstDims.w / crop.viewportWidth),
          height: Math.round(crop.height * firstDims.h / crop.viewportHeight),
        } : undefined;
        await putSlice({
          captureId: this.captureId,
          index: i,
          dataUrl,
          scrollX: scrolled.actualScrollX,
          scrollY: mode === 'viewport' ? 0 : scrolled.actualScrollY,
          bitmapWidth: sourceRect?.width ?? firstDims.w,
          bitmapHeight: sourceRect?.height ?? firstDims.h,
          sourceRect,
          scale: measurement.devicePixelRatio,
        });

        coveredHeight = Math.max(coveredHeight, (mode === 'viewport' ? 0 : scrolled.actualScrollY) + measurement.viewportHeight);
        this.plan.slices[i] = { ...slice, scrollY: mode === 'viewport' ? 0 : scrolled.actualScrollY };
        // Append only after committing this shot. Never rebuild already captured
        // positions: the old bottom slice rarely falls on a regular step boundary.
        if (i === this.plan.slices.length - 1 && mode !== 'viewport' && !this.plan.truncated &&
            scrolled.docHeight > this.plan.totalHeightCss + 1) {
          expansionCount++;
          if (expansionCount >= MAX_INFINITE_SCROLL_EXPANSIONS) {
            this.plan = { ...this.plan, truncated: true, truncationReason: `Stopped after ${MAX_INFINITE_SCROLL_EXPANSIONS} infinite-scroll expansions.` };
          } else {
            this.plan = maybeExtendPlan(this.plan, scrolled.docHeight, planOpts);
          }
        }
        const current = i + 1;
        this.deps.onProgress({
          captureId: this.captureId,
          state: 'capturing',
          current,
          total: this.plan.slices.length,
        });
        await this.rpc
          .request('progress', {
            current,
            total: this.plan.slices.length,
          } satisfies ProgressArgs)
          .catch(() => undefined);
      }

      this.plan = { ...this.plan, totalHeightCss: Math.min(this.plan.totalHeightCss, coveredHeight) };

      /* ---------------------------- stitching ---------------------------- */
      this.setState('stitching');
      await this.rpc.request('cleanup').catch(() => undefined);
      this.rpc.dispose();
      this.rpc = null;

      this.setState('ready');
      return {
        captureId: this.captureId,
        mode,
        url: target.url,
        title: this.deps.title,
        plan: this.plan,
        capturedAt,
        measurement,
      };
    } catch (e) {
      const err = this.cancelled ? this.cancelReason ?? new CaptureError('CANCELLED') : toErr(e);
      this.state = this.cancelled ? 'cancelled' : 'failed';
      // Guaranteed cleanup: restore the page and drop the port.
      try {
        await this.rpc?.request('cleanup');
      } catch {
        /* the tab may be gone; nothing else to restore */
      }
      this.rpc?.dispose();
      this.rpc = null;
      throw err;
    } finally {
      if (this.deps.frame) await maskFrameHosts(target.tabId, this.deps.frame, false).catch(() => undefined);
      if (this.deps.frame) await releaseFrameProbe(target.tabId, this.deps.frame);
      await setMarker(null);
    }
  }

  private throwIfCancelled(): void {
    if (this.cancelled) throw this.cancelReason ?? new CaptureError('CANCELLED');
  }

  private async waitForPort(timeoutMs: number): Promise<chrome.runtime.Port> {
    return Promise.race([
      this.portPromise,
      new Promise<chrome.runtime.Port>((_, reject) =>
        setTimeout(
          () => reject(new CaptureError('INTERNAL', 'content script did not connect')),
          timeoutMs,
        ),
      ),
    ]);
  }
}

function toErr(e: unknown): CaptureError {
  return isCaptureError(e) ? e : new CaptureError('INTERNAL', e instanceof Error ? e.message : String(e));
}
