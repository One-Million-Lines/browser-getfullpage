import { describe, expect, it } from 'vitest';
import { formatCaptureTime, timestampBandMetrics } from '@/preview/timestamp-band';
import { continuousHeight } from '@/capture/geometry';

describe('capture timestamps', () => {
  it('formats the saved capture instant with its local date and timezone', () => {
    const label = formatCaptureTime('2026-09-14T23:15:36Z', 'en-GB', 'Europe/Rome');
    expect(label).toContain('15 Sept 2026');
    expect(label).toContain('01:15:36');
    expect(label).toMatch(/CEST|GMT\+2/);
  });
  it('rejects missing or invalid timestamps rather than inventing today', () => {
    expect(() => formatCaptureTime('invalid')).toThrow();
  });
  it('keeps the added band small and proportional at different resolutions', () => {
    expect(timestampBandMetrics(1280).height).toBe(60);
    expect(timestampBandMetrics(640).height).toBe(34);
  });
});

describe('capture coverage safeguard', () => {
  it('allows overlaps but rejects uncovered internal rows', () => {
    expect(continuousHeight([0,798,1200,1998,2200],800)).toBe(3000);
    expect(() => continuousHeight([0,798,1200,2200],800)).toThrow(/gap/);
  });
  it('only allocates captured height at a slice limit', () => {
    expect(continuousHeight([0,798,1596],800)).toBe(2396);
  });
});
