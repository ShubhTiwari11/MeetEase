/** Formats seconds as mm:ss or hh:mm:ss. */
export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds || 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe % 1) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/** Splits long transcripts into overlapping chunks that fit an LLM context. */
export function chunkSegments<T extends { text: string }>(
  segments: T[],
  maxChars = 12_000,
  overlap = 1,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let size = 0;

  for (const segment of segments) {
    const len = segment.text.length + 1;
    if (size + len > maxChars && current.length > 0) {
      chunks.push(current);
      current = overlap > 0 ? current.slice(-overlap) : [];
      size = current.reduce((acc, s) => acc + s.text.length + 1, 0);
    }
    current.push(segment);
    size += len;
  }
  if (current.length) chunks.push(current);
  return chunks.length ? chunks : [[]];
}

export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/**
 * Words whose immediate repetition is normally intentional or grammatical
 * ("very very", "no no", "had had"). Accidental ASR duplication usually hits
 * content words like "documentation documentation", so those are the only ones
 * we collapse.
 */
const INTENTIONAL_REPEATS = new Set(
  `very really no yes yeah yep nope okay ok so well bye hi hello hey ha haha there now come go had that this is was were do did does can could should would will just only even still never always all both each every please sorry wow oh ah hmm mm right sure fine good great nice thank thanks again more much many long far little bit big small fast slow early late same new old first last you we i they he she it`.split(
    /\s+/,
  ),
);

/**
 * Collapses an accidentally duplicated content word ("documentation
 * documentation") while preserving deliberate spoken repetition ("very very",
 * "no no"). Only immediate duplicates of words longer than three characters
 * are removed; function words and interjections are left alone because their
 * repetition is often meaningful.
 */
export function collapseDuplicateWords(text: string): string {
  return text.replace(/\b([A-Za-z][A-Za-z'-]*)\b(?:\s+\1\b)+/gi, (match, word: string) => {
    const lower = word.toLowerCase();
    if (word.length < 4 || INTENTIONAL_REPEATS.has(lower)) return match;
    return word;
  });
}

/** Remove control characters and collapse whitespace from transcript input. */
export function normalizeText(text: string, max = 20_000): string {
  return text
    // eslint-disable-next-line no-control-regex -- stripping control chars is the intent
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * Parses natural-language deadlines ("Friday", "tomorrow", "next Monday",
 * "Dec 12", "by end of week") relative to a reference date. Returns null when
 * the text is ambiguous instead of guessing.
 */
export function parseDeadline(text: string | undefined | null, from = new Date()): Date | null {
  if (!text) return null;
  const value = text.toLowerCase().trim();
  const base = new Date(from);
  base.setHours(17, 0, 0, 0);

  if (/\b(today|eod|end of day)\b/.test(value)) return base;
  if (/\btomorrow\b/.test(value)) {
    base.setDate(base.getDate() + 1);
    return base;
  }
  if (/\b(end of week|eow|this week)\b/.test(value)) {
    const day = base.getDay();
    const delta = day === 0 ? 5 : 5 - day;
    base.setDate(base.getDate() + (delta < 0 ? 0 : delta));
    return base;
  }
  if (/\bnext week\b/.test(value)) {
    base.setDate(base.getDate() + 7);
    return base;
  }
  if (/\bnext month\b/.test(value)) {
    base.setMonth(base.getMonth() + 1);
    return base;
  }

  const weekday = DAY_NAMES.findIndex((d) => new RegExp(`\\b${d}\\b`).test(value));
  if (weekday !== -1) {
    const current = base.getDay();
    let delta = (weekday - current + 7) % 7;
    if (delta === 0) delta = 7;
    if (/\bnext\b/.test(value)) delta = delta <= 6 ? delta : delta + 7;
    base.setDate(base.getDate() + delta);
    return base;
  }

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    parsed.setHours(17, 0, 0, 0);
    return parsed;
  }

  const monthDay = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/i);
  if (monthDay) {
    const candidate = new Date(`${monthDay[1]} ${monthDay[2]} ${base.getFullYear()}`);
    if (!Number.isNaN(candidate.getTime())) {
      candidate.setHours(17, 0, 0, 0);
      if (candidate.getTime() < from.getTime()) candidate.setFullYear(base.getFullYear() + 1);
      return candidate;
    }
  }
  return null;
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
