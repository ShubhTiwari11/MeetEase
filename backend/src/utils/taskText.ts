/**
 * Small, deterministic helpers for recognising task-like transcript text.
 *
 * These are shared by segment merging (transcript.service) and heuristic task
 * extraction so both layers agree on what counts as an assignment and what is
 * only a continuation of one. They intentionally stay conservative: when a
 * fragment could introduce a different owner, it is not treated as a
 * continuation.
 */

const NAMED_ASSIGNMENT_RE =
  /\b[A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?\s+(?:will|is going to|needs? to|must|has to|should)\b/;

const SELF_COMMIT_RE =
  /\b(?:i will|i'll|i am going to|i'm going to|i can|let me|i need to|i should|i'll take|i will take)\b/i;

const DIRECT_ASSIGN_RE = /^(?:please|kindly|can you|could you|would you|will you)\b/i;

/**
 * A subjectless task noun phrase followed by a deadline, e.g.
 * "Database testing by Saturday." It deliberately allows only a few plain
 * words before the deadline, so full sentences and imperatives do not match.
 */
const CONTINUATION_FRAGMENT_RE =
  /^[A-Za-z][A-Za-z0-9&/'’+-]*(?:\s+[A-Za-z][A-Za-z0-9&/'’+-]*){0,4}\s+(?:by|before|due(?:\s+on)?|until)\s+[^,;!?]+[.!?]?$/;

/**
 * Starts that would indicate a new sentence/instruction rather than a
 * noun-phrase continuation. Imperative verbs are rejected because an
 * imperative has no explicit owner and must not silently inherit one.
 */
const CONTINUATION_REJECT_START_RE =
  /^(?:the|a|an|this|that|these|those|our|their|his|her|my|your|its|it|we|i|you|he|she|they|there|next|steps?|deadline|timeline|please|kindly|review|send|update|prepare|create|build|fix|deploy|test|write|design|schedule|share|migrate|integrate|implement|contact|book|call|check|confirm|assign|deliver|document|investigate|plan|draft|publish|ship|launch|release|onboard|set|reach|make|ensure|follow|sync|verify|validate|refactor|research|present|submit|handle|manage|coordinate|lead|own|oversee|finalise|finalize|organise|organize|prioritise|prioritize|optimise|optimize|standardise|standardize|analyse|analyze|summarise|summarize|realise|realize|customise|customize|localise|localize|digitise|digitize)\b/i;

const DATE_ONLY_RE =
  /^(?:today|tomorrow|tonight|next\s+|this\s+|coming\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|weekend|month)$/i;

/** True when the text contains a clear, owner-bearing assignment. */
export function looksLikeTaskAssignment(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    NAMED_ASSIGNMENT_RE.test(trimmed) ||
    SELF_COMMIT_RE.test(trimmed) ||
    (DIRECT_ASSIGN_RE.test(trimmed) && /\b(?:will|can|could|would|should|must|need)\b/i.test(trimmed))
  );
}

/**
 * True for a subjectless work noun phrase with a deadline, such as
 * "Database testing by Saturday." or "API integration and docs by Friday."
 * Such a fragment cannot name a different owner, so it is safe to attach it to
 * the immediately preceding assignment from the same speaker.
 */
export function isTaskContinuationFragment(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 8 || trimmed.length > 120) return false;
  if (!CONTINUATION_FRAGMENT_RE.test(trimmed)) return false;
  if (CONTINUATION_REJECT_START_RE.test(trimmed)) return false;
  // Anything that names a subject/owner or carries a modal is a full
  // assignment ("Priya will handle database testing…"), never a continuation.
  if (looksLikeTaskAssignment(trimmed)) return false;
  if (/\b(?:i|we|you|he|she|they|it)\b/i.test(trimmed)) return false;
  if (
    /\b(?:will|would|should|could|can|must|may|might|is going to|are going to|needs? to|has to|have to)\b/i.test(
      trimmed,
    )
  ) {
    return false;
  }

  const beforeDeadline = trimmed
    .replace(/\s+(?:by|before|due(?:\s+on)?|until)\s+[\s\S]*$/i, '')
    .trim();
  const words = beforeDeadline.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 5) return false;
  // "Saturday by Saturday" is a date, not a piece of work.
  if (words.every((word) => DATE_ONLY_RE.test(word))) return false;
  return true;
}

/**
 * Joins a continuation onto its assignment with "and", keeping acronyms such
 * as "API" capitalised while lower-casing an ordinary sentence-initial noun.
 */
export function joinTaskContinuation(previous: string, continuation: string): string {
  const base = previous.replace(/[.!?]["')\]]*\s*$/, '').trim();
  const next = continuation.trim().replace(/^(?:and|also|plus|then)\s+/i, '');
  const alreadyHasConnector = /^(?:and|also|plus|then)\b/i.test(continuation.trim());
  if (alreadyHasConnector) return `${base} ${continuation.trim()}`;
  const normalised = /^[A-Z][a-z]/.test(next) ? next.charAt(0).toLowerCase() + next.slice(1) : next;
  return `${base} and ${normalised}`;
}
