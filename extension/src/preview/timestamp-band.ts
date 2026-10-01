import { canvasToBlob, createCanvas, decodeBitmap } from '@/capture/canvas';
import type { EditedImage } from './edit-image';

export type TimestampPosition = 'none' | 'top' | 'bottom';
export const TIMESTAMP_BACKGROUND = '#f1f5f9';
export const TIMESTAMP_COLOR = '#334155';
export const TIMESTAMP_URL_COLOR = '#475569';

export function formatCaptureTime(capturedAt: string, locale?: string, timeZone?: string): string {
  const date = new Date(capturedAt);
  if (!Number.isFinite(date.getTime())) throw new Error('The screenshot capture time is unavailable.');
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short', timeZone,
  }).format(date);
}

export function timestampBandMetrics(width: number): { height: number; fontSize: number; padding: number } {
  const fontSize = Math.max(1, Math.min(24, width / 48));
  return { height: Math.max(1, Math.ceil(fontSize * 2.5)), fontSize, padding: fontSize };
}

/** Wraps a string at character boundaries so each segment fits within maxWidth. */
function wrapText(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (ctx.measureText(text).width <= maxWidth) return [text];
  const lines: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    let end = remaining.length;
    while (end > 1 && ctx.measureText(remaining.slice(0, end)).width > maxWidth) end--;
    lines.push(remaining.slice(0, end));
    remaining = remaining.slice(end);
  }
  return lines;
}

/**
 * Returns the url-row font size and line height for a given image width,
 * matching the canvas rendering done in addTimestampBand.
 */
export function urlRowMetrics(width: number): { fontSize: number; lineHeight: number } {
  const fontSize = Math.max(1, Math.min(16, width / 72));
  return { fontSize, lineHeight: Math.ceil(fontSize * 1.5) };
}

/**
 * Estimates the total band height (date row + URL rows if provided).
 * Uses an average character-width approximation so it stays synchronous.
 */
export function timestampBandTotalHeight(width: number, url?: string): number {
  const metrics = timestampBandMetrics(width);
  if (!url) return metrics.height;
  const { fontSize, lineHeight } = urlRowMetrics(width);
  const avgCharWidth = fontSize * 0.58;
  const maxCharsPerLine = Math.max(1, Math.floor((width - metrics.padding * 2) / avgCharWidth));
  const lineCount = Math.max(1, Math.ceil(url.length / maxCharsPerLine));
  return metrics.height + lineCount * lineHeight + Math.ceil(metrics.padding / 2);
}

/** Adds space outside the captured pixels. It never covers screenshot content. */
export async function addTimestampBand(
  source: Blob,
  text: string,
  position: 'top' | 'bottom',
  url?: string,
): Promise<EditedImage> {
  const bitmap = await decodeBitmap(source);
  try {
    const metrics = timestampBandMetrics(bitmap.width);
    const maxTextWidth = Math.max(1, bitmap.width - metrics.padding * 2);

    let urlLines: string[] = [];
    let urlBandHeight = 0;
    if (url) {
      const { fontSize, lineHeight } = urlRowMetrics(bitmap.width);
      const { ctx: measureCtx } = createCanvas(1, 1);
      measureCtx.font = `${fontSize}px system-ui, sans-serif`;
      urlLines = wrapText(measureCtx, url, maxTextWidth);
      urlBandHeight = urlLines.length * lineHeight + Math.ceil(metrics.padding / 2);
    }

    const bandHeight = metrics.height + urlBandHeight;
    const height = bitmap.height + bandHeight;
    const { canvas, ctx } = createCanvas(bitmap.width, height);
    ctx.drawImage(bitmap, 0, position === 'top' ? bandHeight : 0);

    const y = position === 'top' ? 0 : bitmap.height;
    ctx.fillStyle = TIMESTAMP_BACKGROUND;
    ctx.fillRect(0, y, bitmap.width, bandHeight);

    // Date/time row — centred
    ctx.fillStyle = TIMESTAMP_COLOR;
    ctx.font = `${metrics.fontSize}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bitmap.width / 2, y + metrics.height / 2, maxTextWidth);

    // URL rows — left-aligned, below the date row
    if (urlLines.length > 0) {
      const { fontSize, lineHeight } = urlRowMetrics(bitmap.width);
      ctx.fillStyle = TIMESTAMP_URL_COLOR;
      ctx.font = `${fontSize}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const urlStartY = y + metrics.height + Math.ceil(metrics.padding / 4);
      for (let i = 0; i < urlLines.length; i++) {
        ctx.fillText(urlLines[i], metrics.padding, urlStartY + i * lineHeight);
      }
    }

    return { blob: await canvasToBlob(canvas, 'image/png'), width: bitmap.width, height };
  } finally { bitmap.close?.(); }
}
