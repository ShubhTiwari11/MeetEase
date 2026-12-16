import { describe, expect, it } from 'vitest';
import {
  clamp,
  formatClock,
  formatDuration,
  formatMinutes,
  getErrorMessage,
  initials,
  parseClock,
  parseDate,
  pluralize,
  relativeTime,
  statusLabel,
  titleCase,
  truncate,
} from './utils';

describe('formatting helpers', () => {
  it('formats durations consistently', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(9_000)).toBe('9s');
    expect(formatDuration(61_000)).toBe('1m 1s');
    expect(formatDuration(3_660_000)).toBe('1h 1m');
  });

  it('formats and parses transcript clocks', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(65)).toBe('01:05');
    expect(formatClock(3_725)).toBe('1:02:05');
    expect(parseClock('01:30')).toBe(90);
    expect(parseClock('1:02:05')).toBe(3_725);
    expect(parseClock('2.5')).toBe(150);
    expect(parseClock('nope')).toBeNull();
  });

  it('formats minutes', () => {
    expect(formatMinutes(0)).toBe('0 min');
    expect(formatMinutes(90_000)).toBe('2 min');
  });
});

describe('text helpers', () => {
  it('derives initials', () => {
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('grace')).toBe('G');
    expect(initials()).toBe('?');
  });

  it('truncates without cutting words at the boundary', () => {
    expect(truncate('short')).toBe('short');
    expect(truncate('one two three', 7)).toBe('one two…');
  });

  it('pluralizes counts', () => {
    expect(pluralize(1, 'meeting')).toBe('1 meeting');
    expect(pluralize(2, 'meeting')).toBe('2 meetings');
    expect(pluralize(2, 'person', 'people')).toBe('2 people');
  });

  it('title-cases status values', () => {
    expect(titleCase('in_progress')).toBe('In Progress');
    expect(statusLabel('todo')).toBe('To do');
    expect(statusLabel('unknown-state')).toBe('Unknown State');
    expect(statusLabel()).toBe('—');
  });

  it('extracts safe error messages', () => {
    expect(getErrorMessage('broken')).toBe('broken');
    expect(getErrorMessage(new Error('boom'))).toBe('boom');
    expect(getErrorMessage(null)).toMatch(/Something went wrong/);
  });
});

describe('date and number helpers', () => {
  it('parses only valid dates', () => {
    expect(parseDate('not a date')).toBeNull();
    expect(parseDate(null)).toBeNull();
    expect(parseDate('2026-01-01T10:00:00.000Z')?.getUTCFullYear()).toBe(2026);
  });

  it('describes relative times', () => {
    expect(relativeTime(new Date().toISOString())).toBe('just now');
    expect(relativeTime(new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString())).toBe('2h ago');
    expect(relativeTime(new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString())).toBe('in 2h');
  });

  it('clamps values', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
});
