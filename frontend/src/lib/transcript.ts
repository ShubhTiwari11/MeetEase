/**
 * Ordering helpers for live transcript segments. Mic and system (tab) audio
 * arrive over independent streams, so a segment from one source can reach the
 * browser after a later segment from the other source. The live transcript
 * must still read chronologically and keep source labels intact.
 */

export interface OrderableSegment {
  _id?: string;
  startTime: number;
  endTime?: number;
  source?: string;
  sequence?: number;
}

const SOURCE_ORDER: Record<string, number> = {
  mic: 0,
  system: 1,
  'browser-speech': 2,
  upload: 3,
  mock: 4,
};

export function compareSegmentsChronologically(a: OrderableSegment, b: OrderableSegment): number {
  const startDiff = (a.startTime ?? 0) - (b.startTime ?? 0);
  if (Math.abs(startDiff) > 0.0001) return startDiff;
  const sourceDiff = (SOURCE_ORDER[a.source || ''] ?? 9) - (SOURCE_ORDER[b.source || ''] ?? 9);
  if (sourceDiff !== 0) return sourceDiff;
  const endDiff = (a.endTime ?? a.startTime ?? 0) - (b.endTime ?? b.startTime ?? 0);
  if (Math.abs(endDiff) > 0.0001) return endDiff;
  return (a.sequence ?? 0) - (b.sequence ?? 0);
}

/** Returns a new array with the segment inserted once in chronological order. */
export function mergeSegmentInOrder<T extends OrderableSegment>(segments: T[], incoming: T): T[] {
  if (incoming._id && segments.some((item) => item._id === incoming._id)) return segments;
  return [...segments, incoming].sort(compareSegmentsChronologically);
}
