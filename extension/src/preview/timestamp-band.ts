import { canvasToBlob, createCanvas, decodeBitmap } from '@/capture/canvas';
import type { EditedImage } from './edit-image';

export type TimestampPosition = 'none' | 'top' | 'bottom';
export const TIMESTAMP_BACKGROUND = '#f1f5f9';
export const TIMESTAMP_COLOR = '#334155';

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

/** Adds space outside the captured pixels. It never covers screenshot content. */
export async function addTimestampBand(source: Blob, text: string, position: 'top' | 'bottom'): Promise<EditedImage> {
  const bitmap = await decodeBitmap(source);
  try {
    const metrics = timestampBandMetrics(bitmap.width);
    const height = bitmap.height + metrics.height;
    const { canvas, ctx } = createCanvas(bitmap.width, height);
    ctx.drawImage(bitmap, 0, position === 'top' ? metrics.height : 0);
    const y = position === 'top' ? 0 : bitmap.height;
    ctx.fillStyle = TIMESTAMP_BACKGROUND;
    ctx.fillRect(0, y, bitmap.width, metrics.height);
    ctx.fillStyle = TIMESTAMP_COLOR;
    ctx.font = `${metrics.fontSize}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bitmap.width / 2, y + metrics.height / 2, Math.max(1, bitmap.width - metrics.padding * 2));
    return { blob: await canvasToBlob(canvas, 'image/png'), width: bitmap.width, height };
  } finally { bitmap.close?.(); }
}
