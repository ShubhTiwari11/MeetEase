import {
  AnalysisSegment,
  ChatAnswer,
  ExtractedTask,
  InsightPayload,
  SummaryPayload,
} from './types';
import { collapseDuplicateWords, parseDeadline } from '../../utils/text';
import { fallbackSpeakerName } from '../../utils/speaker';
import { estimateTimestampForText } from '../transcript.service';

/**
 * Local, deterministic transcript analysis. This is NOT an LLM: it performs
 * extractive/rule-based analysis over the real transcript. Results are always
 * labelled as "heuristic" by the API and UI. It never invents facts — every
 * string returned is derived from transcript text or from counts.
 */

const STOPWORDS = new Set(
  `a about above after again against all am an and any are aren't as at be because been before being below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down during each few for from further had hadn't has hasn't have haven't having he her here hers herself him himself his how i i'm if in into is isn't it it's its itself just let's may me might more most must mustn't my myself no nor not of off on once only or other ought our ours ourselves out over own same shall shan't she should shouldn't so some such than that that's the their theirs them themselves then there these they they're this those through to too under until up very was wasn't we were weren't what when where which while who whom why will with won't would wouldn't you your yours yourself yourselves okay ok yeah yes right well thing things going gonna really actually maybe kind sort lot think know like want need needs get got make made also now today`
    .split(/\s+/)
    .filter(Boolean),
);

const FILLER_START =
  /^(um+|uh+|okay|ok|so|well|yeah|yes|right|alright|i mean|you know|anyway|like|and|but)[,.\s]+/i;

const DECISION_RE =
  /\b(we|i|team|everyone|they|he|she)\b[^.!?]{0,60}\b(decided|agreed|approved|concluded|chose|settled on|signed off|finalized|will go with)\b/i;
const DECISION_WORD_RE = /\b(decision|we're going with|the plan is)\b/i;
const PROBLEM_RE =
  /\b(problem|issue|bug|blocker|blocked|risk|concern|delay|failing|failed|broken|struggl\w*|bottleneck|conflict|downside)\b/i;
const UNRESOLVED_RE =
  /\b(not sure|unclear|unknown|tbd|to be decided|open question|needs? discussion|decide later|revisit|pending clarification)\b|\?\s*$/i;
const FUTURE_RE =
  /\b(will|going to|plan to|need to|needs to|should|must|next step|follow up|action item|take care of|assign(?:ed)?|deliver|deadline|due)\b/i;
const ACTION_VERB_RE =
  /\b(complete|finish|review|send|update|prepare|create|build|fix|deploy|test|write|design|schedule|share|migrate|integrate|implement|contact|book|call|check|confirm|assign|deliver|document|investigate|plan|draft|publish|ship|launch|release|onboard|roll out|set up|reach out|make sure|ensure|follow up|sync with|verify|validate|refactor|research|present|submit|handle|manage|coordinate|lead|own|oversee|finalise|finalize|organise|organize|prioritise|prioritize|optimise|optimize|standardise|standardize|analyse|analyze|summarise|summarize|realise|realize|customise|customize|localise|localize|digitise|digitize)\b/i;
const URGENT_RE = /\b(asap|urgent|critical|immediately|today|blocker|top priority)\b/i;
const LOW_RE = /\b(when you can|whenever|low priority|later|eventually|nice to have)\b/i;

interface Sentence {
  text: string;
  speaker: string;
  startTime: number;
  /** Original analysis segment (with constituent `parts` when merged). */
  segment?: AnalysisSegment;
}

const clean = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(FILLER_START, '')
    .trim();

/**
 * ASR often drops the punctuation between a work assignment and the decision
 * or follow-up that came next. These clause starts let analysis split them
 * again instead of treating a whole run-on as one sentence.
 */
const DECISION_CLAUSE_PATTERN =
  '(?:we|i|the team|everyone|everybody|they)\\s+(?:have\\s+)?(?:decided|agreed|approved|concluded|chose|settled on|will go with)';
const FOLLOW_UP_CLAUSE_PATTERN =
  '(?:(?:our|their|the)\\s+(?:next|follow[- ]?up|upcoming)\\s+(?:meeting|call|sync|review|check[- ]?in|catch[- ]?up|stand[- ]?up)|(?:next|another|follow[- ]?up|upcoming)\\s+(?:meeting|call|sync|review|check[- ]?in|catch[- ]?up|stand[- ]?up))(?=\\s+(?:is|are|was|were|will|would|has|have|at|on|for|in|scheduled|planned|meeting|call|sync|review|check[- ]?in|catch[- ]?up|stand[- ]?up)\\b|[.,;!?]|$)';
const CLAUSE_BOUNDARY_RE = new RegExp(
  `(?<=[.!?])\\s+|(?:,\\s*|\\s+)(?=${DECISION_CLAUSE_PATTERN}\\b)|(?:,\\s*|\\s+)(?=${FOLLOW_UP_CLAUSE_PATTERN})`,
  'i',
);

const INLINE_NOISE_CAPTION_RE =
  /\s*[([](?:keyboard(?:\s+(?:typing|clicking|clicks?|sounds?|noise))?|gavel(?:\s+bangs?)?|typing|clicking|clicks?|music|soft music|silence|inaudible|blank[_\s-]?audio|no(?:ne)? audio)[^\])]*[\])]\s*/gi;

/** Collapses "the mean, the mean, the mean…" decoder loops in stored text. */
function collapseRepeatedPhrases(text: string): string {
  const repeat = /\b([a-z][a-z']*(?:\s+[a-z][a-z']*){0,3})(?:(?:\s*,\s*|\s+)\1\b){2,}/gi;
  let current = text;
  for (let i = 0; i < 3; i++) {
    const next = current.replace(repeat, '$1');
    if (next === current) break;
    current = next;
  }
  return current;
}

function splitSentences(segments: AnalysisSegment[]): Sentence[] {
  const out: Sentence[] = [];
  for (const segment of segments) {
    const text = collapseDuplicateWords(
      collapseRepeatedPhrases(segment.text.replace(INLINE_NOISE_CAPTION_RE, ' ')),
    )
      .replace(/\s+/g, ' ')
      .replace(/\s+([.,!?])/g, '$1')
      .trim();
    if (!text) continue;
    // Split sentences at punctuation, and before a decision/follow-up clause
    // that ASR attached to the previous sentence without punctuation.
    const parts = text.split(CLAUSE_BOUNDARY_RE);
    let searchFrom = 0;
    parts.forEach((part) => {
      const rawIndex = text.indexOf(part, searchFrom);
      const charOffset = rawIndex >= 0 ? rawIndex : searchFrom;
      searchFrom = Math.max(searchFrom, charOffset + part.length);
      const sentence = clean(part);
      if (sentence.length < 12) return;
      // Merged analysis segments carry the original unmerged transcript lines
      // in `parts`; use the supporting constituent segment's real timestamp so
      // each sentence cites its own moment instead of the block's start time.
      const startTime = estimateTimestampForText(segment, part, charOffset);
      out.push({
        text: sentence.slice(0, 500),
        speaker: segment.speaker || fallbackSpeakerName(),
        startTime,
        segment,
      });
    });
  }
  return out;
}

const FOLLOW_UP_MEETING_RE =
  /\b(?:(?:next|another|follow[- ]?up|upcoming|future|review|weekly|daily|progress)\s+){1,2}(?:meeting|call|sync|check[- ]?in|catch[- ]?up|stand[- ]?up|review)\b|\b(?:schedule|set up|arrange|plan|book)\b[^.!?]{0,30}\b(?:meeting|call|sync|review|check[- ]?in)\b/i;

const FOLLOW_UP_DAY_PATTERN =
  '(?:(?:next\\s+|this\\s+|coming\\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|month|weekend)|today|tomorrow|tonight)';
const FOLLOW_UP_TIME_PATTERN =
  '(?:\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|a\\.(?=\\s|$|[),;])|p\\.(?=\\s|$|[),;]))|\\d{1,2}:\\d{2})';

const FOLLOW_UP_DATE_RE = new RegExp(
  `\\b(?:(?:on|by|before|for)\\s+)?(${FOLLOW_UP_DAY_PATTERN})(?:\\s*,?\\s*(?:at|around|@)\\s*(${FOLLOW_UP_TIME_PATTERN}))?`,
  'i',
);
const FOLLOW_UP_TIME_FIRST_RE = new RegExp(
  `\\b(?:at|around|@)\\s*(${FOLLOW_UP_TIME_PATTERN})\\s+(?:on\\s+)?(${FOLLOW_UP_DAY_PATTERN})`,
  'i',
);
const FOLLOW_UP_BARE_TIME_RE = new RegExp(
  `\\b(?:at|around|@)\\s*(${FOLLOW_UP_TIME_PATTERN})`,
  'i',
);

interface FollowUpSchedule {
  day?: string;
  time?: string;
  index: number;
  length: number;
}

/**
 * Reads the complete explicitly stated follow-up schedule. Times are only kept
 * when the transcript actually states them ("Monday at 10am"); a day alone
 * never gains an invented time.
 */
function extractFollowUpSchedule(text: string): FollowUpSchedule | undefined {
  const timeFirst = text.match(FOLLOW_UP_TIME_FIRST_RE);
  if (timeFirst) {
    return {
      day: timeFirst[2].replace(/\s+/g, ' ').trim(),
      time: timeFirst[1].replace(/\s+/g, ' ').trim(),
      index: timeFirst.index ?? 0,
      length: timeFirst[0].length,
    };
  }
  const date = text.match(FOLLOW_UP_DATE_RE);
  if (date) {
    return {
      day: date[1].replace(/\s+/g, ' ').trim(),
      time: date[2]?.replace(/\s+/g, ' ').trim(),
      index: date.index ?? 0,
      length: date[0].length,
    };
  }
  const bareTime = text.match(FOLLOW_UP_BARE_TIME_RE);
  if (bareTime) {
    return {
      time: bareTime[1].replace(/\s+/g, ' ').trim(),
      index: bareTime.index ?? 0,
      length: bareTime[0].length,
    };
  }
  return undefined;
}

function displayFollowUpSchedule(schedule?: FollowUpSchedule): string | undefined {
  if (!schedule) return undefined;
  const day = schedule.day?.replace(/\s+/g, ' ').trim();
  const time = schedule.time
    ?.replace(/\s+/g, ' ')
    .replace(/a\.?\s*m\.?/gi, 'am')
    .replace(/p\.?\s*m\.?/gi, 'pm')
    // ASR can truncate "10 a.m." to "10 a."; the transcript still contains the
    // marker, so keep the time instead of silently dropping it.
    .replace(/\b(\d{1,2}(?::\d{2})?)\s*a\.(?=\s|$|[),;])/gi, '$1am')
    .replace(/\b(\d{1,2}(?::\d{2})?)\s*p\.(?=\s|$|[),;])/gi, '$1pm')
    .replace(/[.,;:]+$/, '')
    .trim();
  if (!day && !time) return undefined;
  if (!day) return `at ${time}`;
  const noPreposition =
    /^(?:today|tomorrow|tonight|next\s+(?:week|month|weekend)|this\s+(?:week|month|weekend))$/i.test(day);
  const dayPart = noPreposition ? day : `on ${day}`;
  return time ? `${dayPart} at ${time}` : dayPart;
}

function isFollowUpSentence(text: string): boolean {
  return FOLLOW_UP_MEETING_RE.test(text);
}

/**
 * Extracts only explicitly stated follow-up meetings / review dates from the
 * transcript. Never invents a date: when no day is stated the recommendation
 * simply flags the follow-up that was mentioned.
 */
export function extractFollowUpRecommendations(segments: AnalysisSegment[]): string[] {
  const out: string[] = [];
  for (const sentence of splitSentences(segments)) {
    if (!isFollowUpSentence(sentence.text)) continue;
    if (/\b(no|not|cancel(?:led|ed)?|without any)\s+(?:next|follow[- ]?up|review|another)\b/i.test(sentence.text)) {
      continue;
    }
    const schedule = extractFollowUpSchedule(sentence.text);
    const scheduleText = displayFollowUpSchedule(schedule);
    const isReview = /\breview\b/i.test(sentence.text);
    const label = isReview ? 'Next review' : 'Next follow-up';
    const meetingMatch = sentence.text.match(FOLLOW_UP_MEETING_RE);
    // When a merged block contains several sentences, cite the constituent
    // transcript part that actually contains the follow-up meeting/date/time.
    let mentionTime = sentence.startTime;
    if (sentence.segment) {
      const startIndex = Math.min(
        meetingMatch?.index ?? 0,
        schedule?.index ?? Number.POSITIVE_INFINITY,
      );
      const endIndex = Math.max(
        (meetingMatch?.index ?? 0) + (meetingMatch?.[0].length ?? 0),
        schedule ? schedule.index + schedule.length : 0,
      );
      const anchor = Number.isFinite(startIndex)
        ? sentence.text.slice(startIndex, endIndex)
        : sentence.text;
      mentionTime = estimateTimestampForText(sentence.segment, anchor || sentence.text);
    }
    const recommendation = scheduleText
      ? `${label} meeting ${scheduleText} (mentioned at ${formatTime(Math.round(mentionTime))}).`
      : `${label} meeting mentioned at ${formatTime(Math.round(mentionTime))}: "${trimToWords(
          condenseSentence(sentence.text),
          24,
        )}"`;
    if (out.some((existing) => jaccard(existing, recommendation) >= 0.6 || existing.includes(recommendation))) {
      continue;
    }
    out.push(recommendation);
    if (out.length >= 4) break;
  }
  return out;
}

const TOPIC_SKIP = new Set(
  `will would could should can may might must shall going gonna needs need need to also then just now today tomorrow weekday monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december complete completes completed finish finishes finished handle handles handled review reviewed prepare prepared create created update updated send sent make made take take care get got ensure ensures check checked please kindly`.split(
    /\s+/,
  ),
);

function topicFromSentence(text: string): string {
  const words = text
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const keywords = words.filter((word) => {
    const lower = word.toLowerCase();
    return (
      lower.length > 2 &&
      !STOPWORDS.has(lower) &&
      !TOPIC_SKIP.has(lower) &&
      !/^\d+$/.test(lower)
    );
  });
  const chosen = keywords.slice(0, 3);
  return chosen.length ? titleCase(chosen.join(' ')) : 'Discussion update';
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function keyPhrases(sentences: Sentence[], limit = 6): string[] {
  const counts = new Map<string, number>();
  for (const sentence of sentences) {
    const words = sentence.text
      .toLowerCase()
      .replace(/[^a-z0-9'\s-]/g, ' ')
      .split(/\s+/);
    for (let size = 3; size >= 1; size--) {
      for (let i = 0; i + size <= words.length; i++) {
        const slice = words.slice(i, i + size);
        if (slice.some((w) => STOPWORDS.has(w) || w.length < 3)) continue;
        const phrase = slice.join(' ');
        if (/^\d+$/.test(phrase.replace(/\s/g, ''))) continue;
        counts.set(phrase, (counts.get(phrase) || 0) + (size === 1 ? 1 : 1.4));
      }
    }
  }
  const ranked = [...counts.entries()]
    .filter(([phrase, count]) => count >= 1 && phrase.length >= 4)
    .sort((a, b) => b[1] - a[1]);
  const selected: string[] = [];
  for (const [phrase] of ranked) {
    if (selected.length >= limit) break;
    if (selected.some((s) => s.includes(phrase) || phrase.includes(s))) continue;
    selected.push(phrase);
  }
  return selected.map((p) => p.replace(/\b\w/g, (c) => c.toUpperCase()));
}

function jaccard(a: string, b: string): number {
  const sa = new Set(tokens(a));
  const sb = new Set(tokens(b));
  if (!sa.size || !sb.size) return 0;
  let intersection = 0;
  for (const t of sa) if (sb.has(t)) intersection++;
  return intersection / (sa.size + sb.size - intersection);
}

function dedupeStrings(items: string[], threshold = 0.82): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (!out.some((existing) => jaccard(existing, item) >= threshold)) out.push(item);
  }
  return out;
}

function scoreSentence(sentence: Sentence, index: number, total: number) {
  let score = 1;
  const len = sentence.text.length;
  if (len >= 40 && len <= 220) score += 1.2;
  if (len > 320) score -= 0.6;
  if (DECISION_RE.test(sentence.text) || DECISION_WORD_RE.test(sentence.text)) score += 2.2;
  if (PROBLEM_RE.test(sentence.text)) score += 1.4;
  if (FUTURE_RE.test(sentence.text)) score += 0.9;
  if (/\b\d+(\.\d+)?%|\b\d{2,}\b/.test(sentence.text)) score += 0.5;
  if (index < total * 0.25) score += 0.4;
  return score;
}

function titleCase(value: string): string {
  return value.replace(/\b\w/g, (c) => c.toUpperCase());
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function trimToWords(text: string, maxWords: number): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return text;
  return `${words.slice(0, maxWords).join(' ').replace(/[,;:\-–—]+$/, '')}…`;
}

/** Removes disfluencies and filler so summaries read as writing, not transcript. */
function condenseSentence(text: string): string {
  return clean(text)
    .replace(/\b(?:um+|uh+|er+|ah+)\b[,.\s]*/gi, '')
    .replace(
      /\b(?:you know|i mean|kind of|sort of|basically|actually|literally|to be honest|at the end of the day)\b[,.\s]*/gi,
      '',
    )
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;:\s]+/, '')
    .trim();
}

/**
 * Picks a small number of high-signal, non-duplicative sentences and trims them
 * to a target length. This is what keeps heuristic summaries from becoming a
 * transcript dump.
 */
function selectSummarySentences(
  scored: { sentence: Sentence; score: number }[],
  maxSentences: number,
  maxWords: number,
): string[] {
  const selected: string[] = [];
  let usedWords = 0;
  for (const { sentence } of scored) {
    if (selected.length >= maxSentences) break;
    if (UNRESOLVED_RE.test(sentence.text) && !DECISION_RE.test(sentence.text)) continue;
    const text = condenseSentence(sentence.text);
    if (text.length < 15) continue;
    if (selected.some((existing) => jaccard(existing, text) >= 0.45)) continue;
    const words = countWords(text);
    if (selected.length > 0 && usedWords + words > maxWords) continue;
    selected.push(trimToWords(text, Math.max(16, maxWords - usedWords)));
    usedWords += countWords(selected[selected.length - 1]);
  }
  return selected;
}

export function summarizeHeuristic(segments: AnalysisSegment[]): SummaryPayload {
  const sentences = splitSentences(segments);
  if (sentences.length === 0) {
    return {
      executiveSummary:
        'There is not enough finalized speech in this meeting to generate a summary yet.',
      overview: 'No transcript segments were available.',
      discussionPoints: [],
      keyTakeaways: [],
      decisions: [],
      problems: [],
      unresolvedQuestions: [],
      quotes: [],
      nextSteps: [],
      followUpRecommendations: ['Record a meeting with transcription enabled to generate a summary.'],
      topics: [],
      speakers: [],
    };
  }

  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const taskContexts = extractTasksHeuristic(segments)
    .map((task) => normalize(task.context || task.description || ''))
    .filter((context) => context.length >= 8);
  const isTaskSentence = (sentence: Sentence): boolean => {
    const text = normalize(sentence.text);
    return taskContexts.some(
      (context) => text.includes(context) || (text.length >= 8 && context.includes(text)),
    );
  };
  const isDecisionSentence = (sentence: Sentence): boolean =>
    DECISION_RE.test(sentence.text) || DECISION_WORD_RE.test(sentence.text);

  const scored = sentences.map((sentence, index) => ({
    sentence,
    index,
    score: scoreSentence(sentence, index, sentences.length),
  }));
  const ranked = [...scored].sort((a, b) => b.score - a.score || a.index - b.index);

  const topics = keyPhrases(sentences, 6);
  const followUpRecommendations = extractFollowUpRecommendations(segments);
  const followUpSentences = new Set(
    sentences.filter((sentence) => isFollowUpSentence(sentence.text)),
  );

  // Each section has a distinct job: decisions are confirmed choices, open
  // questions are unresolved, action items are assigned work, and discussion
  // points are the remaining substantive updates/reasoning. Keeping the source
  // sets disjoint prevents the same sentence appearing in multiple sections.
  const decisionEntries: Array<{ text: string; timestamp: number; sentence: Sentence }> = [];
  for (const sentence of sentences) {
    if (!isDecisionSentence(sentence)) continue;
    // Work assignments live in Action Items; a sentence that assigns work is
    // not repeated as a decision.
    if (isTaskSentence(sentence)) continue;
    const text = condenseSentence(sentence.text);
    if (!text) continue;
    if (decisionEntries.some((entry) => jaccard(entry.text, text) >= 0.7)) continue;
    decisionEntries.push({
      text,
      timestamp: Math.round(sentence.startTime),
      sentence,
    });
  }
  const decisionSentences = new Set(decisionEntries.map((entry) => entry.sentence));
  const decisions = decisionEntries
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(0, 6)
    .map(({ text, timestamp }) => ({ text, timestamp }));

  const unresolvedEntries: Array<{ text: string; sentence: Sentence }> = [];
  for (const sentence of sentences) {
    if (decisionSentences.has(sentence)) continue;
    if (isTaskSentence(sentence)) continue;
    if (!UNRESOLVED_RE.test(sentence.text)) continue;
    const text = condenseSentence(sentence.text);
    if (!text) continue;
    if (unresolvedEntries.some((entry) => jaccard(entry.text, text) >= 0.7)) continue;
    unresolvedEntries.push({ text, sentence });
  }
  const unresolvedSet = new Set(unresolvedEntries.map((entry) => entry.sentence));
  const unresolvedQuestions = unresolvedEntries.slice(0, 6).map((entry) => entry.text);

  const problems = dedupeStrings(
    sentences
      .filter(
        (sentence) =>
          PROBLEM_RE.test(sentence.text) &&
          !decisionSentences.has(sentence) &&
          !isTaskSentence(sentence),
      )
      .map((sentence) => trimToWords(condenseSentence(sentence.text), 42)),
  ).slice(0, 6);

  const quoteCandidates = ranked
    .filter(({ sentence }) => sentence.text.length >= 35 && ACTION_VERB_RE.test(sentence.text))
    .slice(0, 6)
    .map(({ sentence }) => ({
      text: sentence.text,
      speaker: sentence.speaker,
      timestamp: Math.round(sentence.startTime),
    }));

  // Condense proportionally to meeting length: short calls get 1–2 sentences,
  // long calls get an executive paragraph. Filler is stripped first.
  const totalWords = sentences.reduce((acc, sentence) => acc + countWords(sentence.text), 0);
  const isShort = totalWords <= 90 || sentences.length <= 7;
  const isLong = totalWords > 320 || sentences.length > 26;
  const maxSentences = isShort ? 2 : isLong ? 4 : 3;
  const maxWords = isShort ? 55 : isLong ? 120 : 85;

  // The executive summary should not simply list action items verbatim; prefer
  // non-task statements (decisions, blockers, outcomes) when available.
  const nonTaskRanked = ranked.filter(({ sentence }) => !isTaskSentence(sentence));
  const summaryPool = nonTaskRanked.some(({ sentence }) => condenseSentence(sentence.text).length >= 15)
    ? nonTaskRanked
    : ranked;
  const summarySentences = selectSummarySentences(summaryPool, maxSentences, maxWords);
  const executiveSummary = summarySentences.join(' ');

  const speakers = [...new Set(sentences.map((s) => s.speaker))].filter(
    (name) => Boolean(name) && name !== 'Unknown speaker',
  );
  const overview = `${sentences.length} analysed statements from ${
    speakers.length || 1
  } ${(speakers.length || 1) === 1 ? 'speaker' : 'speakers'}${
    topics.length ? `, covering ${topics.slice(0, 4).join(', ')}` : ''
  }.`;

  // Discussion points: substantive non-decision, non-action-item, non-question
  // statements, each tied to its own transcript segment timestamp. One point
  // per timestamp keeps unrelated topics from sharing a misleading timestamp.
  const pointByTimestamp = new Map<
    number,
    { sentence: Sentence; details: string; score: number }
  >();
  for (const candidate of ranked) {
    const { sentence } = candidate;
    if (decisionSentences.has(sentence)) continue;
    if (unresolvedSet.has(sentence)) continue;
    if (isTaskSentence(sentence)) continue;
    if (followUpSentences.has(sentence)) continue;
    const details = trimToWords(condenseSentence(sentence.text), 42);
    if (details.length < 20) continue;
    const normalizedDetails = normalize(details);
    if (summarySentences.some((existing) => normalize(existing).includes(normalizedDetails))) {
      continue;
    }
    if (summarySentences.some((existing) => jaccard(existing, details) >= 0.55)) continue;
    const timestamp = Math.round(sentence.startTime);
    const existing = pointByTimestamp.get(timestamp);
    if (!existing || candidate.score > existing.score) {
      pointByTimestamp.set(timestamp, { sentence, details, score: candidate.score });
    }
  }
  const discussionPoints: SummaryPayload['discussionPoints'] = [];
  for (const { sentence, details } of [...pointByTimestamp.values()].sort(
    (a, b) => a.sentence.startTime - b.sentence.startTime,
  )) {
    if (discussionPoints.some((point) => jaccard(point.details, details) >= 0.55)) continue;
    if (discussionPoints.length >= 6) break;
    discussionPoints.push({
      topic: topicFromSentence(sentence.text),
      details,
      timestamp: Math.round(sentence.startTime),
    });
  }

  const normalizedSummary = normalize(executiveSummary);
  const keyPointCandidates = ranked
    .filter(({ sentence }) => !decisionSentences.has(sentence))
    .filter(({ sentence }) => !unresolvedSet.has(sentence))
    .filter(({ sentence }) => !isTaskSentence(sentence))
    .filter(({ sentence }) => !followUpSentences.has(sentence))
    .map(({ sentence }) => condenseSentence(sentence.text))
    .filter((text) => text.length >= 20)
    .filter((text) => !normalizedSummary.includes(normalize(text)))
    .filter((text) => !summarySentences.some((existing) => jaccard(existing, text) >= 0.5))
    .filter((text) => !discussionPoints.some((point) => jaccard(point.details, text) >= 0.6))
    .map((text) => trimToWords(text, 30));
  // Key points must add information: never reuse the executive summary,
  // discussion points, decisions or action items already shown elsewhere.
  const keyTakeaways = dedupeStrings(keyPointCandidates, 0.8).slice(0, 5);

  const genericRecommendations = buildRecommendations({
    decisions: decisions.length,
    problems: problems.length,
    unresolved: unresolvedQuestions.length,
  });
  const mergedFollowUps = dedupeStrings(
    [...followUpRecommendations, ...genericRecommendations],
    0.75,
  ).slice(0, 6);

  return {
    executiveSummary:
      executiveSummary ||
      'The meeting transcript does not contain a clear summary statement. Review the transcript for details.',
    overview,
    discussionPoints,
    keyTakeaways,
    decisions,
    problems,
    unresolvedQuestions,
    quotes: quoteCandidates,
    nextSteps: [],
    followUpRecommendations: mergedFollowUps,
    topics,
    speakers,
  };
}

function buildRecommendations(counts: {
  decisions: number;
  problems: number;
  unresolved: number;
}): string[] {
  const out: string[] = [];
  if (counts.unresolved) {
    out.push(
      `Schedule time to resolve the ${counts.unresolved} unresolved ${
        counts.unresolved === 1 ? 'question' : 'questions'
      } before the next milestone.`,
    );
  }
  if (counts.problems) {
    out.push(`Assign an owner to each of the ${counts.problems} reported issues or risks.`);
  }
  if (counts.decisions) {
    out.push(
      `Share the ${counts.decisions} ${
        counts.decisions === 1 ? 'decision' : 'decisions'
      } with stakeholders who were not present.`,
    );
  }
  if (!out.length) {
    out.push('Share this summary with attendees and confirm next steps at the next sync.');
  }
  return out;
}

const NAME = '([A-Z][a-zA-Z]{1,24}(?:\\s+[A-Z][a-zA-Z]{1,24})?)';

function stripDeadline(title: string): string {
  return title
    .replace(/\b(by|before|due( on)?|until)\s+[^.,;!?]+[.,;!?]*\s*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[,;:\-–—\s]+$/, '')
    .trim();
}

function normalizeTaskKey(title: string, assignee?: string): string {
  return `${title}|${assignee || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9| ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export { normalizeTaskKey };

const NOT_NAMES = new Set([
  'we',
  'i',
  'you',
  'they',
  'he',
  'she',
  'it',
  'the',
  'this',
  'that',
  'there',
  'so',
  'okay',
  'ok',
  'now',
  'then',
  'also',
  'but',
  'and',
  'please',
  'can',
  'could',
  'would',
  'will',
  'our',
  'your',
  'team',
  'everyone',
  'someone',
  'somebody',
  'let',
  "let's",
  'first',
  'next',
  'finally',
]);

const DIRECT_ASSIGN_RE = /^(?:please|kindly|can you|could you|would you|will you)\b/i;
const COMMIT_RE =
  /\b(?:i will|i'll|i am going to|i'm going to|i can|let me|i need to|i should|i'll take|i will take)\b/i;
const SUGGESTION_RE =
  /\b(?:maybe|perhaps|ideally|consider|we could|we might|it would be (?:good|great|helpful) (?:to|if))\b|\b(?:we|you|someone|somebody|they|he|she|it) (?:should|could|might|may|ought to)\b/i;
const RELATIVE_DEADLINE_RE =
  /\b(today|tomorrow|eod|end of day|end of week|next week|next month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;

/**
 * Reads the deadline phrase attached to one clause. Keeping this shared means
 * evidence collection and grounding agree on where the deadline ends, so
 * "by Sunday we have decided…" cannot become a deadline of
 * "Sunday we have decided".
 */
export function extractDeadlineEvidence(text: string): {
  deadlineText?: string;
  deadline: Date | null;
} {
  const match = text.match(
    /\b(?:by|before|due(?:\s+on)?|until)\s+([^.,;!?]{2,40}?)(?=\s+(?:and|then|to|for|with|so)\b|[.,;!?]|$)/i,
  );
  let deadlineText = match ? match[1].trim() : undefined;
  if (deadlineText && deadlineText.length > 20) {
    // "before our next review meeting on Monday" -> keep the actual date
    // phrase ("Monday") as the deadline evidence.
    const day = deadlineText.match(
      /\b(?:on|by|before)\s+((?:next\s+|this\s+|coming\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|month|weekend)|today|tomorrow)\b/i,
    );
    if (day) deadlineText = day[1].trim();
  }
  return {
    deadlineText,
    deadline: deadlineText ? parseDeadline(deadlineText) : null,
  };
}

const CLAUSE_START =
  /^(?:please|kindly|can you|could you|would you|will you|i will|i'll|i am going to|i'm going to|i can|let me|i need to|i should|we will|we'll|we need to|we should|we have decided|we decided|we agreed|i have decided|i decided|the team (?:decided|agreed|should|will|needs? to|must|has to)|(?:everyone|everybody|someone|somebody|each person)\s+(?:should|must|will|needs? to|has to|is going to|can|could)|should|will|must|needs? to|has to|is going to)\b/i;
const NAMED_CLAUSE_START =
  /^[A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?\s+(?:will|is going to|needs? to|must|has to|should|can|could|to)\b/;

function startsAssignmentClause(value: string): boolean {
  return CLAUSE_START.test(value) || NAMED_CLAUSE_START.test(value);
}

/**
 * Splits a spoken sentence that packs several assignments together, e.g.
 * "Ravi will send the deck by Friday, Priya will update pricing by Monday and
 * Arjun will book the venue." Each clause is analysed independently so every
 * named person and deadline is captured.
 */
export function splitAssignmentClauses(text: string): string[] {
  if (text.length < 12) return [];
  // Keep a leading vocative ("Ravi, can you…") attached to its clause instead
  // of splitting the name away from the instruction.
  const vocative = text.match(
    /^(?:hey\s+)?[A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?\s*,\s*/,
  );
  const head = vocative ? vocative[0] : '';
  // Insert clause boundaries even when ASR dropped punctuation: a malformed
  // stacked modal ("…by Saturday should will handle…") or a new capitalized
  // owner followed by a modal ("…by Friday Manish will finish…") starts a new
  // clause. Without this, one assignment could borrow a neighbour's owner or
  // deadline.
  const body = (vocative ? text.slice(head.length) : text)
    .replace(
      /(?<![,;:])\s+(?=(?:should|would|could|can|must)\s+(?:will|would|should|could|can|must)\b)/gi,
      ', ',
    )
    .replace(
      /(?<![,;:])\s+(?=[A-Z][a-z]{1,24}\s+(?:will|is going to|needs? to|must|has to|should)\b)/g,
      ', ',
    )
    // A decision or follow-up often follows a task with no punctuation at all
    // ("…by Sunday we have decided… our next meeting…"). Split there so the
    // task clause never absorbs the decision or schedule as its evidence.
    .replace(
      new RegExp(`(?<![,;:])\\s+(?=${DECISION_CLAUSE_PATTERN}\\b)`, 'gi'),
      ', ',
    )
    .replace(
      new RegExp(`(?<![,;:])\\s+(?=${FOLLOW_UP_CLAUSE_PATTERN})`, 'gi'),
      ', ',
    );

  // Split on clause separators while keeping every word. "and" is often part
  // of a verb phrase ("handle integration and testing"), so a fragment only
  // becomes its own clause when, after removing a leading connector, it starts
  // a real assignment ("Shubh will…", "Priya will…", "can you…").
  const trimClause = (value: string) =>
    value
      .replace(
        /[\s,;:]*(?:(?:and|then|also|but|so|plus)\s+)?(?:(?:he|she|they|it|we|i|you)\s+)?(?:will|would|should|could|can|must|may|might|is going to|are going to)?[\s,;:]*$/i,
        '',
      )
      .trim();
  const pieces = body.split(/(\s*;\s*|\s*,\s*|\s+(?:and|then|also)\s+)/i);
  const clauses: string[] = [];
  let buffer = '';
  for (let index = 0; index < pieces.length; index++) {
    const rawPiece = pieces[index];
    if (!rawPiece) continue;
    // Even indices are text fragments; odd indices are separators.
    if (index % 2 === 1) {
      if (buffer) {
        const separator = /;/.test(rawPiece)
          ? '; '
          : rawPiece.includes(',')
            ? ', '
            : ` ${rawPiece.trim()} `;
        buffer += separator;
      }
      continue;
    }
    const original = rawPiece.trim();
    if (!original) continue;
    const cleaned = original
      .replace(/^[,;:\s]+/, '')
      .replace(/^(?:(?:and|then|also|but|so|plus)\b[,:\s]*)+/i, '')
      .trim();
    if (cleaned.length >= 10 && startsAssignmentClause(cleaned)) {
      if (buffer.trim()) clauses.push(trimClause(buffer));
      buffer = cleaned;
    } else {
      buffer = buffer ? `${buffer}${original}` : original;
    }
  }
  if (buffer.trim()) clauses.push(trimClause(buffer));
  const merged = clauses.length ? clauses.filter(Boolean) : [trimClause(body)];
  if (head && merged.length) merged[0] = `${head}${merged[0]}`;
  return merged.filter((clause) => clause.length >= 10);
}

export function cleanAssignee(value?: string): string | undefined {
  if (!value) return undefined;
  const name = value
    .trim()
    .replace(/[,:;]+$/, '')
    .replace(/^the\s+/i, '')
    .trim();
  if (!name || NOT_NAMES.has(name.toLowerCase())) return undefined;
  // Diarization labels and capture-source labels are not people. Never turn
  // "Speaker 2" or "Microphone" into an invented owner.
  if (
    /^(speaker(\s*\d+)?|microphone(\s*\(browser\))?|system audio|meeting audio|imported audio|demo audio|browser speech|unknown( speaker)?|you)$/i.test(
      name,
    )
  ) {
    return undefined;
  }
  // All-caps tokens like "The NEAR" are transcription garble/acronyms, not a
  // person. Leaving the task unassigned is honest; inventing an owner is not.
  if (/^[A-Z]{3,}$/.test(name)) return undefined;
  return name.slice(0, 120);
}

export function extractTasksHeuristic(segments: AnalysisSegment[]): ExtractedTask[] {
  const sentences = splitSentences(segments);
  const tasks: ExtractedTask[] = [];

  for (const sentence of sentences) {
    for (const raw of splitAssignmentClauses(sentence.text)) {
      if (raw.length < 12) continue;
      if (!ACTION_VERB_RE.test(raw)) continue;

      const commaNameMatch = raw.match(new RegExp(`^(?:hey\\s+)?${NAME}\\s*,\\s*(.+)$`));
      const directed = DIRECT_ASSIGN_RE.test(raw) || Boolean(commaNameMatch) || /\bassign(?:ed)?\b/i.test(raw);
      const suggests = SUGGESTION_RE.test(raw) && !directed;
      const hasCue = FUTURE_RE.test(raw) || directed || COMMIT_RE.test(raw) || suggests;
      if (!hasCue) continue;

      let assignee: string | undefined;
      let working = raw;

      if (commaNameMatch) {
        assignee = cleanAssignee(commaNameMatch[1]);
        working = commaNameMatch[2];
      }

      if (!assignee) {
        const willMatch = raw.match(
          new RegExp(`\\b${NAME}\\s+(?:will|is going to|needs? to|must|has to|should)\\b`),
        );
        if (willMatch) assignee = cleanAssignee(willMatch[1]);
      }

      if (!assignee) {
        // Require the assignment preposition so phrases like "their assigned
        // task before Monday" are never mistaken for a person named
        // "task before". Supports both "assigned (it) to Ravi" and
        // "assign Ravi to review…".
        const assignMatch =
          raw.match(new RegExp(`\\bassign(?:ed)?\\s+(?:it\\s+)?to\\s+${NAME}\\b`)) ||
          raw.match(new RegExp(`\\bassign\\s+${NAME}\\s+to\\b`));
        if (assignMatch) assignee = cleanAssignee(assignMatch[1]);
      }

      if (!assignee) {
        const askMatch = raw.match(new RegExp(`\\b(?:ask|tell|have|get)\\s+${NAME}\\s+to\\b`));
        if (askMatch) assignee = cleanAssignee(askMatch[1]);
      }

      if (!assignee && COMMIT_RE.test(raw)) {
        // Only the named speaker can be the owner of a self-commitment. Never
        // invent an owner when attribution is unavailable.
        assignee = cleanAssignee(sentence.speaker);
      }

      if (!assignee) {
        const toMatch = raw.match(new RegExp(`\\b${NAME}\\s+to\\s+(?:[a-z]+\\s+){0,2}?([a-z]+)\\b`));
        if (toMatch && ACTION_VERB_RE.test(toMatch[2])) assignee = cleanAssignee(toMatch[1]);
      }

      const deadlineEvidence = extractDeadlineEvidence(raw);
      let deadlineText = deadlineEvidence.deadlineText;
      const deadline = deadlineEvidence.deadline;
      if (!deadlineText) {
        const relative = raw.match(RELATIVE_DEADLINE_RE);
        if (relative && (FUTURE_RE.test(raw) || directed)) deadlineText = relative[1];
      }
      const resolvedDeadline = deadlineText ? deadline ?? parseDeadline(deadlineText) : null;

      let title = working
        .replace(/^(?:please|kindly|can you|could you|would you|will you)\s+/i, '')
        .replace(/^(?:so|okay|ok|alright|and|but|then|also)\b[,.\s]*/i, '')
        // Strip conversational lead-ins before the actual assignment
        // ("team, I would like to discuss that Shubh will…").
        .replace(
          /^(?:(?:team|guys|everyone|folks)\b[,:\s]*)?(?:i would like to (?:discuss|say|mention)|i want to (?:discuss|say)|let me (?:share|say)|the (?:main )?point is)\b(?:\s+that)?\s+/i,
          '',
        )
        .replace(
          new RegExp(
            `^(?:${assignee ? NAME + '\\s+' : ''})?(?:will|is going to|needs? to|should|must|has to|to|can|could)\\s+`,
            'i',
          ),
          '',
        )
        // When the owner could not be trusted (e.g. all-caps garble like
        // "The NEAR"), still strip the assignment phrase so the task title
        // describes the work instead of the bad name.
        .replace(/^the\s+[a-z]{2,24}\s+(?:will|is going to|needs? to|must|has to|should|can|could)\s+/i, '')
        .replace(/^[A-Z]{3,}\s+(?:will|is going to|needs? to|must|has to|should|can|could)\s+/, '')
        // Stacked or malformed modal openers ("should will handle…") left
        // behind when ASR mishears an owner's name.
        .replace(
          /^(?:(?:will|would|should|could|can|must|may|might|is going to|are going to|needs? to|has to|have to)\s+)+/i,
          '',
        )
        .replace(/^(?:i will|i'll|i am going to|i'm going to|i can|let me|i need to|i should)\s+/i, '')
        .replace(
          /^(?:we|you|they|someone|somebody|everyone)\s+(?:should|could|might|may|need to|needs to|must|can)\s+/i,
          '',
        )
        .replace(/\b(action item|follow[- ]?up on|take care of)\b:?\s*/i, '')
        .replace(/\(([^)]*)\)/g, ' ')
        .trim();
      // Keep the actionable core: drop a trailing illustrative clause
      // ("…handle the API integration and he will also be able to…").
      title = title
        .replace(
          /\s+(?:and|but|so)\s+(?:he|she|they|it|we)\s+(?:will|would|should|could|can|must)\b[\s\S]*$/i,
          '',
        )
        .trim();
      title = collapseDuplicateWords(stripDeadline(title)).replace(/\s+/g, ' ').trim();
      title = title.charAt(0).toUpperCase() + title.slice(1);
      title = title.replace(/[.!?]+$/, '').trim();
      if (title.length < 8) continue;
      if (title.length > 140) title = `${title.slice(0, 137).trim()}…`;
      if (/^(it|that|this|there|they|we)\b/i.test(title)) continue;
      if (/^(if|when|once|after)\b/i.test(title)) continue;

      const priority: ExtractedTask['priority'] = URGENT_RE.test(raw)
        ? 'urgent'
        : LOW_RE.test(raw)
          ? 'low'
          : resolvedDeadline && resolvedDeadline.getTime() - Date.now() < 3 * 24 * 60 * 60 * 1000
            ? 'high'
            : 'medium';

      const dependencyMatch = raw.match(/\b(?:after|once|depends on|blocked by)\s+([^.,;]+)/i);

      const task: ExtractedTask = {
        title,
        description: condenseSentence(raw),
        assigneeName: assignee?.slice(0, 120),
        deadlineText,
        deadline: resolvedDeadline,
        priority,
        dependencies: dependencyMatch ? [dependencyMatch[1].trim()] : [],
        context: raw,
        sourceSpeaker: sentence.speaker,
        sourceTimestamp: Math.round(
          sentence.segment ? estimateTimestampForText(sentence.segment, raw) : sentence.startTime,
        ),
        suggested: suggests,
        confidence: Math.min(
          0.92,
          Math.max(
            0.3,
            0.5 +
              (assignee ? 0.15 : 0) +
              (deadlineText ? 0.13 : 0) +
              (resolvedDeadline ? 0.06 : 0) -
              (suggests ? 0.1 : 0),
          ),
        ),
      };

      const duplicate = tasks.some(
        (existing) =>
          (existing.assigneeName || '') === (task.assigneeName || '') &&
          jaccard(existing.title, task.title) > 0.7,
      );
      if (!duplicate) tasks.push(task);
      if (tasks.length >= 100) return tasks;
    }
  }

  return tasks;
}

export function insightsHeuristic(input: {
  summary?: SummaryPayload | null;
  segments: AnalysisSegment[];
  taskCount: number;
  decisions: number;
  openQuestions: number;
}): InsightPayload {
  const sentences = splitSentences(input.segments);
  const summary = input.summary || summarizeHeuristic(input.segments);
  const risks = dedupeStrings(
    sentences
      .filter((s) => /\b(risk|concern|downside|threat|may fail|could break)\b/i.test(s.text))
      .map((s) => s.text),
  ).slice(0, 6);
  const blockers = dedupeStrings(
    sentences
      .filter((s) => /\b(blocker|blocked|waiting on|cannot proceed|can't proceed)\b/i.test(s.text))
      .map((s) => s.text),
  ).slice(0, 6);
  const speakers = new Set(
    input.segments.map((s) => s.speaker).filter((s) => s && s !== 'Unknown speaker'),
  );

  const clarity = clamp(45 + input.decisions * 9 - input.openQuestions * 5, 5, 95);
  const actionability = clamp(40 + input.taskCount * 11, 5, 95);
  const participation = speakers.size ? clamp(35 + speakers.size * 13, 5, 95) : null;

  return {
    topics: summary.topics,
    decisions: summary.decisions.map((d) => d.text),
    risks,
    blockers,
    openQuestions: summary.unresolvedQuestions,
    recommendations: summary.followUpRecommendations,
    effectiveness: {
      clarity: {
        score: clarity,
        label: clarity > 70 ? 'Clear' : clarity > 45 ? 'Moderate' : 'Needs attention',
        note: 'Estimated from decisions and open questions detected in the transcript.',
      },
      actionability: {
        score: actionability,
        label: actionability > 70 ? 'Actionable' : actionability > 45 ? 'Moderate' : 'Needs attention',
        note: `Estimated from ${input.taskCount} extracted action item(s).`,
      },
      participation: {
        score: participation,
        label: participation === null ? 'Unavailable' : participation > 65 ? 'Balanced' : 'Limited',
        note:
          participation === null
            ? 'Speaker attribution was not available for this meeting.'
            : `Estimated from ${speakers.size} identified speaker(s). This is not a judgement of individuals.`,
      },
    },
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function answerHeuristic(
  question: string,
  segments: (AnalysisSegment & { id?: string; meetingTitle?: string })[],
): ChatAnswer {
  const queryTokens = tokens(question);
  const scored = segments
    .map((segment) => {
      const segmentTokens = new Set(tokens(segment.text));
      let score = 0;
      for (const token of queryTokens) {
        if (segmentTokens.has(token)) score += 1;
        else if (segment.text.toLowerCase().includes(token)) score += 0.4;
      }
      return { segment, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  if (!scored.length) {
    return {
      answer:
        "I couldn't find that in this meeting's transcript. Try using different keywords, or check that the relevant part of the meeting was transcribed.",
      citations: [],
    };
  }

  const citations = scored.map(({ segment }) => ({
    segmentId: segment.id,
    timestamp: Math.round(segment.startTime),
    speaker: segment.speaker,
    quote: segment.text.slice(0, 400),
    meetingTitle: (segment as any).meetingTitle,
  }));

  const lines = citations
    .map((c) => `- [${formatTime(c.timestamp!)}] ${c.speaker}: "${c.quote}"`)
    .join('\n');

  return {
    answer: `Here are the most relevant moments from the transcript:\n\n${lines}\n\nNo LLM is configured, so this is direct transcript retrieval rather than a synthesised answer.`,
    citations,
  };
}

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function titleHeuristic(segments: AnalysisSegment[]): string | null {
  const sentences = splitSentences(segments);
  if (!sentences.length) return null;
  const topics = keyPhrases(sentences, 2);
  if (topics[0] && topics[0].length > 3) {
    return `${titleCase(topics[0])} discussion`.slice(0, 80);
  }
  const first = sentences[0].text.replace(/[.!?]+$/, '');
  return first.length > 8 ? first.slice(0, 70) : null;
}

export function followUpEmailHeuristic(input: {
  meetingTitle: string;
  summary?: SummaryPayload | null;
  tasks: {
    title: string;
    assigneeName?: string;
    deadlineText?: string;
    deadline?: Date | null;
  }[];
  recipients?: string[];
}): { subject: string; body: string } {
  const summary = input.summary;
  const lines: string[] = [`Hi${input.recipients?.length ? ` ${input.recipients.join(', ')}` : ' team'},`, ''];
  lines.push(`Thanks for the discussion on "${input.meetingTitle}". Here is a short recap.`);
  lines.push('');
  if (summary?.executiveSummary) {
    lines.push('Summary', summary.executiveSummary, '');
  }
  if (summary?.decisions?.length) {
    lines.push('Decisions');
    summary.decisions.forEach((d) => lines.push(`- ${d.text}`));
    lines.push('');
  }
  if (input.tasks.length) {
    lines.push('Action items');
    for (const task of input.tasks) {
      const owner = task.assigneeName ? `${task.assigneeName} — ` : '';
      const due = task.deadlineText
        ? ` (due ${task.deadlineText})`
        : task.deadline
          ? ` (due ${task.deadline.toDateString()})`
          : '';
      lines.push(`- ${owner}${task.title}${due}`);
    }
    lines.push('');
  } else {
    lines.push('Action items', 'No action items were captured in the transcript.', '');
  }
  if (summary?.unresolvedQuestions?.length) {
    lines.push('Open questions');
    summary.unresolvedQuestions.forEach((q) => lines.push(`- ${q}`));
    lines.push('');
  }
  lines.push('Best,', 'MeetEase');
  return {
    subject: `Follow-up: ${input.meetingTitle}`,
    body: lines.join('\n'),
  };
}

export function agendaHeuristic(input: {
  title: string;
  topics: string[];
  openQuestions: string[];
  pendingTasks: { title: string; assigneeName?: string }[];
}): string {
  const lines = [`Agenda — ${input.title}`, ''];
  let index = 1;
  if (input.pendingTasks.length) {
    lines.push(`${index++}. Review open action items`);
    input.pendingTasks.slice(0, 5).forEach((t) => {
      lines.push(`   - ${t.title}${t.assigneeName ? ` (${t.assigneeName})` : ''}`);
    });
  }
  if (input.openQuestions.length) {
    lines.push(`${index++}. Resolve open questions`);
    input.openQuestions.slice(0, 5).forEach((q) => lines.push(`   - ${q}`));
  }
  if (input.topics.length) {
    lines.push(`${index++}. Continue discussion`);
    input.topics.slice(0, 5).forEach((t) => lines.push(`   - ${t}`));
  }
  if (index === 1) {
    lines.push('1. Review progress since the last meeting');
    lines.push('2. Discuss current priorities');
    lines.push('3. Confirm next steps and owners');
  }
  return lines.join('\n');
}
