import { describe, expect, it } from 'vitest';
import { mergeSegmentInOrder, type OrderableSegment } from './transcript';

function segment(
  id: string,
  startTime: number,
  source: OrderableSegment['source'],
  text = id,
): OrderableSegment & { text: string } {
  return { _id: id, startTime, endTime: startTime + 1, source, text };
}

describe('live transcript ordering', () => {
  it('keeps mic and tab-audio segments chronological even when they arrive out of order', () => {
    let items: (OrderableSegment & { text: string })[] = [];
    items = mergeSegmentInOrder(items, segment('system-2', 6, 'system'));
    items = mergeSegmentInOrder(items, segment('mic-1', 1, 'mic'));
    items = mergeSegmentInOrder(items, segment('mic-3', 12, 'mic'));
    items = mergeSegmentInOrder(items, segment('system-1', 5, 'system'));

    expect(items.map((item) => item._id)).toEqual(['mic-1', 'system-1', 'system-2', 'mic-3']);
    expect(items.map((item) => item.source)).toEqual(['mic', 'system', 'system', 'mic']);
  });

  it('ignores duplicate deliveries of the same persisted segment', () => {
    const first = segment('mic-1', 2, 'mic', 'Hello team');
    const items = mergeSegmentInOrder([first], { ...first });
    expect(items).toHaveLength(1);
    expect(items[0]).toBe(first);
  });

  it('breaks exact timestamp ties deterministically by source then sequence', () => {
    const items = mergeSegmentInOrder(
      mergeSegmentInOrder(
        [
          { _id: 'b', startTime: 4, source: 'system', sequence: 2 },
          { _id: 'a', startTime: 4, source: 'mic', sequence: 1 },
        ],
        { _id: 'c', startTime: 4, source: 'mic', sequence: 0 },
      ),
      { _id: 'd', startTime: 4, source: 'mic', sequence: 3 },
    );
    expect(items.map((item) => item._id)).toEqual(['c', 'a', 'd', 'b']);
  });
});
