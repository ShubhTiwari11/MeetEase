import { Types } from 'mongoose';
import { Meeting } from '../../models/Meeting';
import { MeetingSummary } from '../../models/MeetingSummary';
import { ActionItem } from '../../models/ActionItem';
import { MeetingChatMessage } from '../../models/MeetingChatMessage';
import { User } from '../../models/User';
import { env } from '../../config/env';
import { HttpError, notFound } from '../../utils/httpError';
import { formatTimestamp, parseDeadline } from '../../utils/text';
import { logger } from '../../utils/logger';
import { emitToMeeting } from '../../sockets/registry';
import { createNotification } from '../notification.service';
import {
  agendaHeuristic,
  answerHeuristic,
  cleanAssignee,
  extractDeadlineEvidence,
  extractFollowUpRecommendations,
  extractTasksHeuristic,
  followUpEmailHeuristic,
  insightsHeuristic,
  normalizeTaskKey,
  splitAssignmentClauses,
  summarizeHeuristic,
  titleHeuristic,
} from './heuristic';
import {
  AGENDA_SYSTEM,
  AGGREGATE_SYSTEM,
  CHAT_SYSTEM,
  CHUNK_SUMMARY_SYSTEM,
  FOLLOWUP_SYSTEM,
  INSIGHTS_SYSTEM,
  SUMMARY_SYSTEM,
  TASKS_SYSTEM,
  TITLE_SYSTEM,
  buildTranscriptText,
} from './prompts';
import {
  AnalysisSegment,
  ChatCitation,
  ExtractedTask,
  InsightPayload,
  SummaryPayload,
} from './types';
import { getLLMProvider, llmStatus } from '../../providers/llm';
import { answerMeetingQuestionWithRag, ragStatus } from './rag.service';
import { ProviderError } from '../../providers/llm/types';
import { chunkSegments } from '../../utils/text';
import { buildAnalysisSegments, estimateTimestampForText } from '../transcript.service';
import { TranscriptSegment } from '../../models/TranscriptSegment';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function parseJson<T = any>(raw: string): T {
  let text = raw.trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const firstBrace = text.search(/[{[]/);
  const lastBrace = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError('llm', 'The AI provider returned malformed JSON.', true);
  }
}

/** Retries transient provider failures with a short linear backoff. */
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const retryable = err instanceof ProviderError ? err.retryable : true;
      if (!retryable || attempt === attempts - 1) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw lastError;
}

const asString = (value: unknown, max = 4000): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const asStringArray = (value: unknown, max = 30, itemMax = 1000): string[] =>
  Array.isArray(value)
    ? value
        .map((v) => asString(v, itemMax))
        .filter(Boolean)
        .slice(0, max)
    : [];

function asTimestamp(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
}

function normalizeSummary(raw: any): SummaryPayload {  const executiveSummary = asString(raw?.executiveSummary, 1200);
  const keyTakeaways = asStringArray(raw?.keyTakeaways, 8, 400).filter((point) => {
    const normalized = point.toLowerCase().replace(/[^a-z0-9 ]/g, '');
    const summaryNormalized = executiveSummary.toLowerCase().replace(/[^a-z0-9 ]/g, '');
    return !summaryNormalized.includes(normalized) && normalized.length > 0;
  });
  return {
    executiveSummary,
    overview: asString(raw?.overview, 4000),
    discussionPoints: Array.isArray(raw?.discussionPoints)
      ? raw.discussionPoints
          .map((p: any) => ({
            topic: asString(p?.topic, 200),
            details: asString(p?.details, 2000),
            timestamp: asTimestamp(p?.timestamp),
          }))
          .filter((p: any) => p.topic && p.details)
          .slice(0, 30)
      : [],
    keyTakeaways,
    decisions: Array.isArray(raw?.decisions)
      ? raw.decisions
          .map((d: any) => ({
            text: asString(typeof d === 'string' ? d : d?.text, 1000),
            timestamp: asTimestamp(d?.timestamp),
          }))
          .filter((d: any) => d.text)
          .slice(0, 20)
      : [],
    problems: asStringArray(raw?.problems),
    unresolvedQuestions: asStringArray(raw?.unresolvedQuestions),
    quotes: Array.isArray(raw?.quotes)
      ? raw.quotes
          .map((q: any) => ({
            text: asString(typeof q === 'string' ? q : q?.text, 1000),
            speaker: asString(q?.speaker, 120) || undefined,
            timestamp: asTimestamp(q?.timestamp),
          }))
          .filter((q: any) => q.text)
          .slice(0, 12)
      : [],
    nextSteps: asStringArray(raw?.nextSteps),
    followUpRecommendations: asStringArray(raw?.followUpRecommendations),
    topics: asStringArray(raw?.topics, 20, 100),
    speakers: asStringArray(raw?.speakers, 20, 80),
  };
}

/* ------------------------------------------------------------------ */
/* Transcript grounding                                                */
/* ------------------------------------------------------------------ */

const GROUND_STOPWORDS = new Set(
  `a an and are as at be been being but by can could did do does for from had has have he her him his how i if in into is it its may me might more most must my no not of on or our out over she should so some than that the their them then there these they this those to too under up us very was we were what when where which who whom why will with would you your yours about after again against all am any because before below between both during each few further here herself himself itself myself ourselves own same shall she should through until above once only other ought ours ourselves yourselves okay ok yeah yes right well thing things going gonna really actually maybe kind sort lot think know like want need needs get got make made also now today`.split(
    /\s+/,
  ),
);

/** Content tokens, lightly stemmed so "deploy"/"deployed" compare equal. */
function groundTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(/\s+/)
    .filter((token) => token.length > 2 && !GROUND_STOPWORDS.has(token))
    .map((token) => (token.length >= 6 ? token.slice(0, 6) : token));
}

function tokenSets(text: string): Set<string> {
  return new Set(groundTokens(text));
}

/** True when two strings express essentially the same content. */
function isDuplicateContent(a: string, b: string): boolean {
  const left = tokenSets(a);
  const right = tokenSets(b);
  if (!left.size || !right.size) return false;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  const coverage = shared / Math.min(left.size, right.size);
  if (shared >= 2 && coverage >= 0.75) return true;
  const na = normalizeForMatch(a);
  const nb = normalizeForMatch(b);
  return na.length >= 18 && nb.length >= 18 && (na.includes(nb) || nb.includes(na));
}

/**
 * Finds the transcript segment that actually supports a statement. Returns
 * undefined when no segment has enough lexical overlap — callers then omit the
 * timestamp rather than trusting a number the model made up.
 */
export function findSupportingSegment(
  text: string,
  segments: AnalysisSegment[],
  preferredTimestamp?: number,
): AnalysisSegment | undefined {
  const queryTokens = tokenSets(text);
  if (!queryTokens.size) return undefined;
  const normalizedQuery = normalizeForMatch(text);
  let best: { segment: AnalysisSegment; score: number } | undefined;

  for (const segment of segments) {
    const segTokens = tokenSets(segment.text);
    if (!segTokens.size) continue;
    let shared = 0;
    for (const token of queryTokens) if (segTokens.has(token)) shared += 1;
    if (!shared) continue;
    const coverage = shared / queryTokens.size;
    const normalizedSegment = normalizeForMatch(segment.text);
    const exact =
      normalizedQuery.length >= 8 &&
      (normalizedSegment.includes(normalizedQuery) || normalizedQuery.includes(normalizedSegment));
    const reliable =
      exact ||
      (queryTokens.size <= 2
        ? shared === queryTokens.size
        : shared >= 2 && coverage >= 0.3);
    if (!reliable) continue;
    const candidateTimes = segment.parts?.length
      ? segment.parts.map((part) => part.startTime)
      : [segment.startTime];
    const proximity =
      preferredTimestamp !== undefined
        ? Math.max(
            0,
            0.15 -
              Math.min(...candidateTimes.map((time) => Math.abs(time - preferredTimestamp))) / 1000,
          )
        : 0;
    const score = coverage + shared * 0.05 + (exact ? 1 : 0) + proximity;
    if (!best || score > best.score) best = { segment, score };
  }
  return best?.segment;
}

function sortBySupportingTime<T extends { timestamp?: number }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ta = a.item.timestamp;
      const tb = b.item.timestamp;
      if (ta === undefined && tb === undefined) return a.index - b.index;
      if (ta === undefined) return 1;
      if (tb === undefined) return -1;
      return ta - tb || a.index - b.index;
    })
    .map(({ item }) => item);
}

/**
 * Grounds every timestamp/label in an LLM summary against real transcript
 * segments, removes repeated content across sections, and keeps chronological
 * order. Runs after the model responds (and is idempotent for heuristic data),
 * so no extra AI call is needed.
 */
export function groundSummaryPayload(
  payload: SummaryPayload,
  segments: AnalysisSegment[],
): SummaryPayload {
  const ordered = [...segments].sort((a, b) => a.startTime - b.startTime);
  const heuristicTasks = extractTasksHeuristic(ordered);
  const taskEvidence = heuristicTasks
    .flatMap((task) => [task.title, task.context, task.description])
    .filter((text): text is string => Boolean(text && text.trim().length >= 8));
  // Statements that are already extracted as Action Items must not be repeated
  // as decisions, discussion points, problems, questions or key takeaways.
  const duplicatesActionItem = (text: string): boolean =>
    taskEvidence.some((evidence) => isDuplicateContent(evidence, text));

  const findSupport = (text: string, preferred?: number): AnalysisSegment | undefined =>
    text ? findSupportingSegment(text, ordered, preferred) : undefined;
  const supportTimestamp = (texts: string[], preferred?: number): number | undefined => {
    for (const text of texts) {
      if (!text) continue;
      const match = findSupport(text, preferred);
      if (match) {
        return Math.round(estimateTimestampForText(match, text, undefined));
      }
    }
    return undefined;
  };

  // Decisions first: they take precedence when the model repeats a decision
  // as a discussion point or takeaway.
  const decisions: SummaryPayload['decisions'] = [];
  for (const decision of payload.decisions) {
    if (duplicatesActionItem(decision.text)) continue;
    if (decisions.some((existing) => isDuplicateContent(existing.text, decision.text))) continue;
    decisions.push({
      text: decision.text,
      timestamp: supportTimestamp([decision.text], decision.timestamp),
    });
  }
  const sortedDecisions = sortBySupportingTime(decisions);

  const discussionPoints: SummaryPayload['discussionPoints'] = [];
  for (const point of payload.discussionPoints) {
    if (duplicatesActionItem(point.details)) continue;
    if (sortedDecisions.some((decision) => isDuplicateContent(decision.text, point.details))) continue;
    if (discussionPoints.some((existing) => isDuplicateContent(`${existing.topic} ${existing.details}`, `${point.topic} ${point.details}`))) continue;
    const timestamp =
      supportTimestamp([point.details], point.timestamp) ??
      supportTimestamp([`${point.topic} ${point.details}`], point.timestamp);
    discussionPoints.push({ ...point, timestamp });
  }
  const sortedDiscussionPoints = sortBySupportingTime(discussionPoints);

  // Quotes must stay verbatim. If no segment contains the quote, keep it
  // without a fabricated timestamp/speaker.
  const quotes: SummaryPayload['quotes'] = [];
  for (const quote of payload.quotes) {
    const normalizedQuote = normalizeForMatch(quote.text);
    if (normalizedQuote.length < 6) continue;
    let matched = ordered.find((segment) => normalizeForMatch(segment.text).includes(normalizedQuote));
    if (!matched) {
      const best = findSupportingSegment(quote.text, ordered, quote.timestamp);
      const qTokens = tokenSets(quote.text);
      if (best) {
        const segTokens = tokenSets(best.text);
        let shared = 0;
        for (const token of qTokens) if (segTokens.has(token)) shared += 1;
        if (qTokens.size <= 2 ? shared === qTokens.size : shared / qTokens.size >= 0.6) matched = best;
      }
    }
    if (matched) {
      if (quotes.some((existing) => isDuplicateContent(existing.text, quote.text))) continue;
      quotes.push({
        text: quote.text,
        speaker: matched.speaker,
        timestamp: Math.round(estimateTimestampForText(matched, quote.text, undefined)),
      });
    } else {
      if (quotes.some((existing) => isDuplicateContent(existing.text, quote.text))) continue;
      const speakerKnown = quote.speaker && ordered.some((segment) => segment.speaker === quote.speaker);
      quotes.push({
        text: quote.text,
        speaker: speakerKnown ? quote.speaker : undefined,
        timestamp: undefined,
      });
    }
  }
  const sortedQuotes = sortBySupportingTime(quotes);

  const problems = payload.problems.filter(
    (item, index, list) =>
      !duplicatesActionItem(item) &&
      !list.slice(0, index).some((existing) => isDuplicateContent(existing, item)),
  );
  const unresolvedQuestions = payload.unresolvedQuestions.filter(
    (item, index, list) =>
      !duplicatesActionItem(item) &&
      !list.slice(0, index).some((existing) => isDuplicateContent(existing, item)),
  );

  const keyTakeaways = payload.keyTakeaways.filter((point) => {
    if (duplicatesActionItem(point)) return false;
    if (sortedDecisions.some((decision) => isDuplicateContent(decision.text, point))) return false;
    if (sortedDiscussionPoints.some((discussion) => isDuplicateContent(`${discussion.topic} ${discussion.details}`, point) || isDuplicateContent(discussion.details, point))) return false;
    if (problems.some((problem) => isDuplicateContent(problem, point))) return false;
    if (unresolvedQuestions.some((question) => isDuplicateContent(question, point))) return false;
    return true;
  });
  const distinctTakeaways = keyTakeaways.filter(
    (item, index, list) => !list.slice(0, index).some((existing) => isDuplicateContent(existing, item)),
  );

  // Follow-up meetings/review dates explicitly present in the transcript are
  // always included, even when the model omitted them. Model-suggested
  // follow-ups that name a day/date absent from the transcript are discarded.
  const transcriptNorm = normalizeForMatch(ordered.map((segment) => segment.text).join(' '));
  const explicitFollowUps = extractFollowUpRecommendations(ordered);
  const followUpRecommendations: string[] = [...explicitFollowUps];
  const DATE_TERM_RE =
    /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|tonight)\b/gi;
  const dateTermsIn = (value: string) =>
    [...value.matchAll(DATE_TERM_RE)].map((match) => match[1].toLowerCase());
  const explicitDateTerms = new Set(
    explicitFollowUps.flatMap((item) => dateTermsIn(item)),
  );
  for (const item of payload.followUpRecommendations || []) {
    const text = item.trim();
    if (!text) continue;
    if (followUpRecommendations.some((existing) => isDuplicateContent(existing, text))) continue;
    const dateTerms = dateTermsIn(text);
    if (dateTerms.some((term) => !transcriptNorm.includes(term))) continue;
    // If the transcript explicitly states the review/follow-up day, a model
    // follow-up that substitutes a different day is a contradiction.
    if (
      explicitFollowUps.length &&
      dateTerms.length &&
      dateTerms.some((term) => !explicitDateTerms.has(term))
    ) {
      continue;
    }
    followUpRecommendations.push(text);
    if (followUpRecommendations.length >= 6) break;
  }

  return {
    ...payload,
    discussionPoints: sortedDiscussionPoints,
    decisions: sortedDecisions,
    quotes: sortedQuotes,
    problems,
    unresolvedQuestions,
    keyTakeaways: distinctTakeaways,
    followUpRecommendations,
  };
}

/**
 * Enforces the summary-length contract and removes duplication even when the
 * model ignores the prompt: short meetings get at most 3 sentences, longer
 * meetings at most 5, and key points may not restate the summary.
 */
function enforceSummaryShape(payload: SummaryPayload, segments: AnalysisSegment[]): SummaryPayload {
  const words = segments.reduce(
    (total, segment) => total + segment.text.split(/\s+/).filter(Boolean).length,
    0,
  );
  const maxSentences = words <= 220 ? 3 : 5;
  const sentences = payload.executiveSummary
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  if (sentences.length > maxSentences) {
    payload.executiveSummary = sentences.slice(0, maxSentences).join(' ');
  }

  const normalizedSummary = payload.executiveSummary.toLowerCase().replace(/[^a-z0-9 ]/g, '');
  payload.keyTakeaways = payload.keyTakeaways
    .filter((point) => {
      const normalized = point.toLowerCase().replace(/[^a-z0-9 ]/g, '');
      return normalized.length > 0 && !normalizedSummary.includes(normalized);
    })
    .slice(0, 6);

  return payload;
}

async function loadMeeting(meetingId: string) {
  if (!/^[a-f\d]{24}$/i.test(meetingId)) throw notFound('Meeting not found');
  const meeting = await Meeting.findById(meetingId);
  if (!meeting) throw notFound('Meeting not found');
  return meeting;
}

async function requireAnalysisSegments(meetingId: string): Promise<AnalysisSegment[]> {
  const segments = await buildAnalysisSegments(meetingId);
  if (!segments.length) {
    throw new HttpError(
      422,
      'This meeting has no finalized transcript yet. Record or add speech before generating AI output.',
      'NO_TRANSCRIPT',
    );
  }
  return segments;
}

function aiUnavailable(): never {
  if (!env.ALLOW_HEURISTIC_AI) {
    throw new HttpError(
      503,
      'No AI provider is configured. Add GEMINI_API_KEY to backend/.env (server-side) or enable heuristic analysis.',
      'AI_NOT_CONFIGURED',
    );
  }
  throw new HttpError(503, 'AI is not available right now.', 'AI_NOT_CONFIGURED');
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export async function generateSummaryNow(
  meetingId: string,
  options: { language?: string } = {},
) {
  const meeting = await loadMeeting(meetingId);
  const segments = await requireAnalysisSegments(meetingId);
  const provider = getLLMProvider();

  try {
    let payload: SummaryPayload;
    let providerName = 'heuristic';
    let model = 'local-extractive';
    let chunkCount = 1;
    let providerError: string | undefined;

    if (provider) {
      providerName = provider.id;
      model = provider.model;
      try {
        // Gemini's context window is large, so send the complete finalized
        // transcript and avoid lossy chunking. Other providers keep the
        // conservative chunked path.
        const isGemini = provider.id === 'gemini';
        const fullTranscriptLimit = isGemini ? 400_000 : 13_000;
        const transcriptText = buildTranscriptText(
          segments,
          isGemini ? { maxChars: 400_000 } : {},
        );
        if (transcriptText.length <= fullTranscriptLimit) {
          const raw = await withRetry(() =>
            provider.complete({
              system: SUMMARY_SYSTEM,
              user: `Meeting: ${meeting.title}\nDate: ${(meeting.startedAt || meeting.createdAt).toISOString()}\nLanguage: ${options.language || 'en'}\n\nTRANSCRIPT\n${transcriptText}`,
              json: true,
              maxTokens: 4000,
            }),
          );
          payload = normalizeSummary(parseJson(raw));
        } else {
          const chunks = chunkSegments(segments, 10_000, 2);
          chunkCount = chunks.length;
          const notes: any[] = [];
          for (const chunk of chunks) {
            const raw = await withRetry(() =>
              provider.complete({
                system: CHUNK_SUMMARY_SYSTEM,
                user: buildTranscriptText(chunk),
                json: true,
                maxTokens: 1800,
              }),
            );
            notes.push(parseJson(raw));
          }
          const raw = await withRetry(() =>
            provider.complete({
              system: AGGREGATE_SYSTEM,
              user: `Meeting: ${meeting.title}\nCondensed notes from ${chunks.length} consecutive chunks:\n${JSON.stringify(notes).slice(0, 40_000)}`,
              json: true,
              maxTokens: 4000,
            }),
          );
          payload = normalizeSummary(parseJson(raw));
        }

        if (!payload.executiveSummary) {
          throw new ProviderError(provider.id, 'The AI provider returned an empty summary.', true);
        }
        if (!payload.speakers.length) {
          // Never invent speakers: only mirror labels that already exist.
          payload.speakers = [...new Set(segments.map((s) => s.speaker))].filter(
            (name) => Boolean(name) && name !== 'Unknown speaker',
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'The AI provider failed.';
        logger.warn(`LLM summary failed for ${meetingId}; using labelled heuristic analysis`, err);
        if (!env.ALLOW_HEURISTIC_AI) throw err;
        payload = summarizeHeuristic(segments);
        // Keep the reason visible in logs/UI metadata; label stays honest.
        providerName = 'heuristic';
        model = 'local-extractive';
        chunkCount = 1;
        providerError = message.slice(0, 500);
      }
    } else {
      if (!env.ALLOW_HEURISTIC_AI) aiUnavailable();
      payload = summarizeHeuristic(segments);
    }

    payload = enforceSummaryShape(groundSummaryPayload(payload, segments), segments);

    const summary = await MeetingSummary.findOneAndUpdate(
      { meetingId: meeting._id },
      {
        $set: {
          ...payload,
          meetingId: meeting._id,
          provider: providerName,
          model,
          status: 'ready',
          // Clear a stale error from an earlier failed attempt when Gemini
          // (or the chosen provider) succeeds this time.
          error: providerError || null,
          chunkCount,
          sourceSegmentCount: segments.length,
          generatedAt: new Date(),
          version: 1,
          deletedAt: null,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    await Meeting.updateOne(
      { _id: meeting._id },
      {
        $set: {
          'ai.summaryStatus': 'ready',
          'ai.summaryGeneratedAt': new Date(),
          'ai.summaryError': providerError || null,
          lastActivityAt: new Date(),
          ...(meeting.status === 'recording' || meeting.status === 'scheduled'
            ? {}
            : { status: meeting.status === 'archived' ? 'archived' : 'completed' }),
        },
      },
    );

    if (!meeting.ai?.titleGenerated) {
      await maybeGenerateTitle(meetingId).catch((err) =>
        logger.warn(`Title generation failed for ${meetingId}`, err),
      );
    }

    await notifySummaryReady(meetingId);
    emitToMeeting(meetingId, 'meeting:summary-ready', {
      meetingId,
      provider: providerName,
      status: 'ready',
    });

    return { summary, provider: providerName, model };
  } catch (err) {
    await Meeting.updateOne(
      { _id: meeting._id },
      {
        $set: {
          'ai.summaryStatus': 'failed',
          'ai.summaryError': err instanceof Error ? err.message.slice(0, 500) : 'Summary failed',
        },
      },
    );
    emitToMeeting(meetingId, 'meeting:summary-ready', {
      meetingId,
      status: 'failed',
      error: err instanceof Error ? err.message : 'Summary failed',
    });
    throw err;
  }
}

async function notifySummaryReady(meetingId: string) {
  const meeting = await Meeting.findById(meetingId).select('title ownerId participants');
  if (!meeting) return;
  const recipients = new Set<string>([String(meeting.ownerId)]);
  meeting.participants.forEach((p) => recipients.add(String(p.user)));
  for (const userId of recipients) {
    await createNotification({
      userId,
      type: 'ai_processing_complete',
      title: 'Summary & insights ready',
      message: `AI analysis for "${meeting.title}" has completed.`,
      meetingId,
    }).catch((err) => logger.warn('Summary notification failed', err));
  }
}

export async function maybeGenerateTitle(meetingId: string, force = false) {
  const meeting = await loadMeeting(meetingId);
  if (meeting.ai?.titleGenerated && !force) return meeting.title;
  const segments = await buildAnalysisSegments(meetingId, { limit: 200 });
  if (!segments.length) return meeting.title;

  const provider = getLLMProvider();
  let title: string | null = null;
  if (provider) {
    const raw = await provider.complete({
      system: TITLE_SYSTEM,
      user: buildTranscriptText(segments, { maxChars: 6000 }),
      maxTokens: 40,
      temperature: 0.3,
    });
    title = raw.replace(/^["'#\s]+|["'\s]+$/g, '').slice(0, 120);
  } else {
    title = titleHeuristic(segments);
  }

  if (title && title.length >= 4) {
    await Meeting.updateOne(
      { _id: meeting._id },
      { $set: { title, 'ai.titleGenerated': true } },
    );
    return title;
  }
  return meeting.title;
}

/* ------------------------------------------------------------------ */
/* Action items                                                        */
/* ------------------------------------------------------------------ */

function normalizeTaskStatus(value: unknown): ExtractedTask['status'] | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['todo', 'open', 'pending', 'not_started', 'unstarted', 'blocked'].includes(normalized)) return 'todo';
  if (['in_progress', 'inprogress', 'doing', 'started', 'ongoing', 'in_review'].includes(normalized)) return 'in_progress';
  if (['done', 'complete', 'completed', 'finished'].includes(normalized)) return 'done';
  if (['cancelled', 'canceled', 'dropped'].includes(normalized)) return 'cancelled';
  return undefined;
}

function normalizeExtractedTask(raw: any, fallbackSpeaker?: string): ExtractedTask | null {
  // Accept both the canonical schema (title/assigneeName) and the compact
  // schema some models emit (task/owner/deadline/evidence).
  const title = asString(raw?.title ?? raw?.task, 300)
    .replace(/[.!?]+$/, '')
    .trim();
  if (!title || title.length < 4) return null;

  const priority = ['low', 'medium', 'high', 'urgent'].includes(raw?.priority)
    ? raw.priority
    : 'medium';

  const rawDeadlineText = asString(raw?.deadlineText, 200);
  const rawDeadline = asString(raw?.deadline, 200);
  const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}/.test(value);
  const deadlineText =
    rawDeadlineText || (rawDeadline && !isIsoDate(rawDeadline) ? rawDeadline : undefined);
  let deadline: Date | null = null;
  if (rawDeadline && isIsoDate(rawDeadline)) {
    const parsed = new Date(rawDeadline);
    if (!Number.isNaN(parsed.getTime())) deadline = parsed;
  }
  if (!deadline && deadlineText) deadline = parseDeadline(deadlineText);

  const evidence =
    asString(raw?.sourceQuote, 2000) ||
    asString(raw?.evidence, 2000) ||
    asString(raw?.context, 2000) ||
    undefined;

  return {
    title,
    description: asString(raw?.description, 4000) || evidence || undefined,
    assigneeName: sanitizeAssignee(asString(raw?.assigneeName ?? raw?.owner, 120)),
    deadlineText,
    deadline,
    priority,
    status: normalizeTaskStatus(raw?.status),
    dependencies: asStringArray(raw?.dependencies, 5, 200),
    context: evidence,
    sourceSpeaker: asString(raw?.sourceSpeaker, 120) || fallbackSpeaker,
    sourceTimestamp: asTimestamp(raw?.sourceTimestamp),
    confidence: typeof raw?.confidence === 'number' ? Math.min(1, Math.max(0, raw.confidence)) : 0.7,
    suggested: Boolean(raw?.suggested),
  };
}

/**
 * Rejects capture-source and diarization labels so "Speaker 2" or
 * "Microphone" can never become an invented task owner.
 */
function sanitizeAssignee(name?: string): string | undefined {
  if (!name) return undefined;
  const value = name
    .trim()
    .replace(/[,:;]+$/, '')
    .replace(/^the\s+/i, '')
    .trim();
  if (!value) return undefined;
  if (
    /^(speaker(\s*\d+)?|microphone(\s*\(browser\))?|mic|system audio|meeting audio|imported audio|demo audio|browser speech|unknown( speaker)?|you|entire team|everyone|someone|somebody|the team)$/i.test(
      value,
    )
  ) {
    return undefined;
  }
  // All-caps tokens are acronyms or transcription garble, not person names.
  if (/^[A-Z]{3,}$/.test(value)) return undefined;
  return value.slice(0, 120);
}

const TASK_STOPWORDS = new Set(
  'the and for with from that this will have has had are was were you your our their they them then than into onto when what which who whom how why can could should would may might must not but all any some just about over under after before by to of in on at as is it its we us he she his her him i me my'.split(
    /\s+/,
  ),
);

function taskTitleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((token) => token.length > 2 && !TASK_STOPWORDS.has(token)),
  );
}

function taskSimilarity(a: string, b: string): number {
  const left = taskTitleTokens(a);
  const right = taskTitleTokens(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

const TENTATIVE_RE =
  /\b(maybe|perhaps|possibly|might|could|should consider|consider|explore|evaluate|think about|look into|nice to have|at some point|someday)\b/i;

/**
 * Drops brainstorming that was never assigned. A suggestion with a named owner
 * is kept (it may be actionable); an ownerless "we should maybe consider X" is
 * not a completable action item, even if a vague timeframe was mentioned.
 */
export function isTentativeSuggestion(task: ExtractedTask): boolean {
  if (task.assigneeName) return false;
  if (task.suggested === true) return true;
  if (task.deadlineText || task.deadline) return false;
  const evidence = `${task.title} ${task.description || ''} ${task.context || ''}`;
  return TENTATIVE_RE.test(evidence);
}

/** True when two extracted items describe the same assignment. */
function isSameTask(
  a: { title: string; assigneeName?: string },
  b: { title: string; assigneeName?: string },
): boolean {
  const assigneeA = (a.assigneeName || '').toLowerCase().trim();
  const assigneeB = (b.assigneeName || '').toLowerCase().trim();
  if (assigneeA !== assigneeB) return false;
  return taskSimilarity(a.title, b.title) >= 0.7;
}


const MATCH_STOPWORDS = new Set(
  `the and for with from that this will have has had are was were you your our their they them then than into onto when what which who whom how why can could should would may might must not but all any some just about over under after before by to of in on at as is it its itself we us he she his her him i me my mine`.split(
    /\s+/,
  ),
);

const normalizeForMatch = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Content tokens, lightly stemmed by prefix so "runbook"/"runbooks" match. */
function matchTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(/\s+/)
    .filter((token) => token.length > 2 && !MATCH_STOPWORDS.has(token))
    .map((token) => (token.length >= 6 ? token.slice(0, 6) : token));
}

/**
 * Guarantees that an action item's stored evidence is real transcript text.
 * If the model paraphrased or invented its quote, replace it with the closest
 * verbatim transcript line (or drop it when nothing is close enough).
 */
function groundTaskEvidence(task: ExtractedTask, segments: AnalysisSegment[]): ExtractedTask {
  const transcriptNormalized = normalizeForMatch(segments.map((segment) => segment.text).join(' '));
  const evidenceNormalized = normalizeForMatch(task.context || '');
  const evidenceGrounded =
    evidenceNormalized.length >= 10 && transcriptNormalized.includes(evidenceNormalized);

  if (evidenceGrounded) {
    const containing = segments.find((segment) =>
      normalizeForMatch(segment.text).includes(evidenceNormalized),
    );
    if (containing) {
      task.sourceSpeaker = containing.speaker;
      task.sourceTimestamp = Math.round(
        estimateTimestampForText(containing, task.context || task.description || '', undefined),
      );
    }
    return task;
  }

  const titleTokens = new Set(matchTokens(task.title));
  let best: AnalysisSegment | undefined;
  let bestScore = 0;
  for (const segment of segments) {
    const segmentTokens = new Set(matchTokens(segment.text));
    let score = 0;
    for (const token of titleTokens) if (segmentTokens.has(token)) score += 1;
    if (task.assigneeName && normalizeForMatch(segment.speaker) === normalizeForMatch(task.assigneeName)) {
      score += 0.5;
    }
    if (score > bestScore) {
      bestScore = score;
      best = segment;
    }
  }

  const needed = Math.min(2, Math.max(1, titleTokens.size));
  if (best && bestScore >= needed) {
    task.context = best.text;
    task.description = best.text;
    task.sourceSpeaker = best.speaker;
    task.sourceTimestamp = Math.round(
      estimateTimestampForText(best, task.title, undefined),
    );
  } else {
    // Evidence could not be grounded: never keep a model-invented timestamp
    // or a speaker label from a line that is not in the transcript.
    task.context = undefined;
    task.sourceTimestamp = undefined;
    task.sourceSpeaker = undefined;
  }
  return task;
}

const SELF_COMMIT_RE = /\b(?:i will|i'll|i am going to|i'm going to|i can|let me|i need to|i should)\b/i;

/** Checks whether a name (full or first name) is explicitly mentioned in text. */
function mentionsName(text: string, name?: string): boolean {
  if (!name) return false;
  const normalizedText = ` ${normalizeForMatch(text)} `;
  const normalizedName = normalizeForMatch(name);
  if (!normalizedName) return false;
  if (normalizedText.includes(` ${normalizedName} `)) return true;
  const parts = normalizedName.split(' ').filter((part) => part.length >= 3);
  return parts.some((part) => normalizedText.includes(` ${part} `));
}

interface ClauseEvidence {
  clause: string;
  speaker: string;
  timestamp: number;
  owner?: string;
  deadlineText?: string;
  deadline?: Date | null;
}

/**
 * Reads an explicit owner from a single clause. A name is accepted only when
 * it is grammatically attached to this clause's assignment ("Manish will…",
 * "Manish, please…", "assigned to Manish", "ask Manish to…", or a first-person
 * commitment by the named speaker). It never borrows a name from another
 * clause in the same sentence.
 */
function explicitClauseOwner(clause: string, speaker: string): string | undefined {
  const commaMatch = clause.match(
    /^(?:hey\s+)?([A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?)\s*,\s*(?:please\s+)?(?:can you|could you|would you|will you|please|kindly|you\s+(?:will|should|need to|must|have to|can|could)|i need you to)\b/i,
  );
  if (commaMatch) {
    const owner = cleanAssignee(commaMatch[1]);
    if (owner) return owner;
  }
  const nameModal = clause.match(
    /\b([A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?)\s+(?:will|is going to|needs? to|must|has to|should|can|could|owns|is responsible for)\b/,
  );
  if (nameModal) {
    const owner = cleanAssignee(nameModal[1]);
    if (owner) return owner;
  }
  const assignMatch =
    clause.match(/\bassign(?:ed)?\s+(?:it\s+)?to\s+([A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?)\b/) ||
    clause.match(/\bassign\s+([A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?)\s+to\b/);
  if (assignMatch) {
    const owner = cleanAssignee(assignMatch[1]);
    if (owner) return owner;
  }
  const askMatch = clause.match(
    /\b(?:ask|tell|have|get)\s+([A-Z][a-zA-Z]{1,24}(?:\s+[A-Z][a-zA-Z]{1,24})?)\s+to\b/,
  );
  if (askMatch) {
    const owner = cleanAssignee(askMatch[1]);
    if (owner) return owner;
  }
  if (SELF_COMMIT_RE.test(clause)) {
    const owner = cleanAssignee(speaker);
    if (owner) return owner;
  }
  return undefined;
}

function collectClauseEvidence(ordered: AnalysisSegment[]): ClauseEvidence[] {
  const out: ClauseEvidence[] = [];
  for (const segment of ordered) {
    for (const clause of splitAssignmentClauses(segment.text)) {
      if (clause.trim().length < 8) continue;
      const deadline = extractDeadlineEvidence(clause);
      out.push({
        clause,
        speaker: segment.speaker,
        timestamp: estimateTimestampForText(segment, clause, undefined),
        owner: explicitClauseOwner(clause, segment.speaker),
        deadlineText: deadline.deadlineText,
        deadline: deadline.deadline,
      });
    }
  }
  return out;
}

/**
 * Aligns a model-extracted task's deadline with the clause that supports it.
 * The clause is authoritative: if it states a deadline, use that phrase; if it
 * states none, a model deadline that never appears in the clause must not be
 * persisted. This keeps run-on ASR text from turning "…by Sunday we have
 * decided…" into the deadline "Sunday we have decided".
 */
function groundTaskDeadline(
  task: ExtractedTask,
  clause: string,
  deadlineText?: string,
  deadline?: Date | null,
): void {
  if (deadlineText) {
    task.deadlineText = deadlineText;
    task.deadline = deadline ?? parseDeadline(deadlineText);
    return;
  }
  if (
    task.deadlineText &&
    !normalizeForMatch(clause).includes(normalizeForMatch(task.deadlineText))
  ) {
    task.deadlineText = undefined;
    task.deadline = null;
  }
}

/**
 * Aligns a model-extracted task's assignee with the same clause in the
 * transcript. Uses deterministic clause-level extraction over the supporting
 * segments, so a task is never assigned to a different person than the one
 * named in its transcript clause, and is left unassigned only when no owner
 * is actually stated. Runs locally: no extra LLM call.
 */
export function groundTaskAssignee(
  task: ExtractedTask,
  segments: AnalysisSegment[],
  heuristicPool: ExtractedTask[] = extractTasksHeuristic([...segments].sort((a, b) => a.startTime - b.startTime)),
): ExtractedTask {
  const ordered = [...segments].sort((a, b) => a.startTime - b.startTime);
  const supportSegments = task.context
    ? ordered.filter((segment) => {
        const segNorm = normalizeForMatch(segment.text);
        const ctxNorm = normalizeForMatch(task.context || '');
        return segNorm.includes(ctxNorm) || (segNorm.length >= 12 && ctxNorm.includes(segNorm));
      })
    : [];

  // 1. Locate the exact same clause as the task title. The clause's own
  // explicit owner wins (or clears a guess when the clause names nobody).
  const clauseEvidence = collectClauseEvidence(ordered);
  const contextNorm = normalizeForMatch(task.context || '');
  let bestClause: { evidence: ClauseEvidence; score: number } | undefined;
  for (const evidence of clauseEvidence) {
    const titleScore = taskSimilarity(task.title, evidence.clause);
    if (titleScore < 0.45) continue;
    const clauseNorm = normalizeForMatch(evidence.clause);
    const contextScore =
      contextNorm && (contextNorm.includes(clauseNorm) || clauseNorm.includes(contextNorm))
        ? 0.2
        : 0;
    const score = titleScore + contextScore;
    if (!bestClause || score > bestClause.score) bestClause = { evidence, score };
  }
  if (bestClause) {
    const evidence = bestClause.evidence;
    task.assigneeName = evidence.owner;
    task.context = evidence.clause;
    task.sourceSpeaker = evidence.speaker;
    task.sourceTimestamp = Math.round(evidence.timestamp);
    groundTaskDeadline(task, evidence.clause, evidence.deadlineText, evidence.deadline);
    return task;
  }

  // 2. Match the task to a deterministic clause-level assignment candidate.
  let best: { candidate: ExtractedTask; score: number } | undefined;
  for (const candidate of heuristicPool) {
    const titleScore = taskSimilarity(task.title, candidate.title);
    const contextScore = supportSegments.some((segment) =>
      normalizeForMatch(segment.text).includes(normalizeForMatch(candidate.context || '')),
    )
      ? 0.15
      : 0;
    const timestampScore =
      task.sourceTimestamp !== undefined &&
      candidate.sourceTimestamp !== undefined &&
      Math.abs(task.sourceTimestamp - candidate.sourceTimestamp) < 0.01
        ? 0.25
        : 0;
    const score = titleScore + contextScore + timestampScore;
    if (titleScore < 0.45 && !(timestampScore > 0 && titleScore >= 0.25)) continue;
    if (!best || score > best.score) best = { candidate, score };
  }

  if (best) {
    const candidate = best.candidate;
    // The supporting clause is authoritative: copy its explicit owner, even
    // when that means clearing a model guess that is not in the clause.
    task.assigneeName = candidate.assigneeName;
    if (candidate.context) task.context = candidate.context;
    if (candidate.sourceSpeaker) task.sourceSpeaker = candidate.sourceSpeaker;
    if (candidate.sourceTimestamp !== undefined) {
      task.sourceTimestamp = Math.round(candidate.sourceTimestamp);
    }
    groundTaskDeadline(
      task,
      candidate.context || '',
      candidate.deadlineText,
      candidate.deadline,
    );
    return task;
  }

  // 3. No deterministic assignment matched. Validate any model-provided owner
  // against the evidence sentence; clear it if the name is not there at all.
  if (!task.context) {
    // No transcript evidence for this item at all: do not pretend we know an owner.
    task.assigneeName = undefined;
    return task;
  }
  const matchingClause = clauseEvidence.find((evidence) => {
    const clauseNorm = normalizeForMatch(evidence.clause);
    return clauseNorm && (contextNorm.includes(clauseNorm) || clauseNorm.includes(contextNorm));
  });
  if (matchingClause) {
    task.assigneeName = matchingClause.owner;
    task.sourceSpeaker = matchingClause.speaker;
    task.sourceTimestamp = Math.round(matchingClause.timestamp);
    groundTaskDeadline(
      task,
      matchingClause.clause,
      matchingClause.deadlineText,
      matchingClause.deadline,
    );
    return task;
  }
  if (
    task.assigneeName &&
    !mentionsName(task.context, task.assigneeName) &&
    !(task.assigneeName === task.sourceSpeaker && SELF_COMMIT_RE.test(task.context))
  ) {
    task.assigneeName = undefined;
  }
  groundTaskDeadline(task, task.context);
  return task;
}

/** Grounds evidence, timestamps and ownership for every extracted task. */
export function groundExtractedTasks(
  tasks: ExtractedTask[],
  segments: AnalysisSegment[],
): ExtractedTask[] {
  const ordered = [...segments].sort((a, b) => a.startTime - b.startTime);
  const heuristicPool = extractTasksHeuristic(ordered);
  return tasks.map((task) => groundTaskAssignee(groundTaskEvidence(task, ordered), ordered, heuristicPool));
}

export async function extractTasksNow(
  meetingId: string,
  actorId: string,
  options: { regenerate?: boolean } = {},
) {
  const meeting = await loadMeeting(meetingId);
  const segments = await requireAnalysisSegments(meetingId);
  const provider = getLLMProvider();

  let extracted: ExtractedTask[] = [];
  let providerName = 'heuristic';
  let model = 'local-extractive';
  let providerError: string | undefined;

  if (provider) {
    providerName = provider.id;
    model = provider.model;
    try {
      const raw = await withRetry(() =>
        provider.complete({
          system: TASKS_SYSTEM,
          user: `Today's date (UTC): ${new Date().toISOString().slice(0, 10)}. Resolve every relative deadline against this date.\n\n${buildTranscriptText(
            segments,
            {
              maxChars: provider.id === 'gemini' ? 400_000 : 40_000,
            },
          )}`,
          json: true,
          maxTokens: 6000,
        }),
      );
      const parsed = parseJson<any>(raw);
      const list = Array.isArray(parsed) ? parsed : parsed?.tasks;
      const normalized = (Array.isArray(list) ? list : [])
        .map((item: any) => normalizeExtractedTask(item))
        .filter((t): t is ExtractedTask => Boolean(t));
      extracted = groundExtractedTasks(normalized, segments);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The AI provider failed.';
      logger.warn(`LLM task extraction failed for ${meetingId}; using labelled heuristic extraction`, err);
      if (!env.ALLOW_HEURISTIC_AI) throw err;
      extracted = extractTasksHeuristic(segments);
      providerName = 'heuristic';
      model = 'local-extractive';
      providerError = message.slice(0, 500);
    }
  } else {
    if (!env.ALLOW_HEURISTIC_AI) aiUnavailable();
    extracted = extractTasksHeuristic(segments);
  }

  // Drop ownerless brainstorming before deduplication so a tentative idea can
  // never masquerade as an assignable action item.
  extracted = extracted.filter((task) => !isTentativeSuggestion(task));

  // Deduplicate within the extraction result. Keep every distinct assignment —
  // there is no low cap that would hide assignments in longer meetings.
  const unique: ExtractedTask[] = [];
  for (const task of extracted) {
    if (unique.some((existing) => isSameTask(existing, task))) continue;
    unique.push(task);
  }
  extracted = unique.slice(0, 100);

  if (options.regenerate) {
    await ActionItem.deleteMany({ meetingId: meeting._id, source: 'ai', status: 'todo' });
  }

  const existing = await ActionItem.find({ meetingId: meeting._id }).lean();
  const existingKeys = new Set(existing.map((t) => t.dedupeKey).filter(Boolean) as string[]);

  const participantIds = [
    String(meeting.ownerId),
    ...meeting.participants.map((p) => String(p.user)),
  ];
  const people = await User.find({ _id: { $in: participantIds } }).select('name email').lean();

  const matchedUser = (name?: string) => {
    if (!name) return undefined;
    const target = name.toLowerCase().trim();
    return people.find((person) => {
      const full = person.name.toLowerCase();
      return full === target || full.split(' ')[0] === target || full.includes(target);
    });
  };

  const createdItems: any[] = [];
  let createdCount = 0;

  for (const task of extracted) {
    const dedupeKey = normalizeTaskKey(task.title, task.assigneeName);
    if (existingKeys.has(dedupeKey)) continue;
    if (
      existing.some(
        (item) =>
          !item.deletedAt &&
          isSameTask(
            { title: item.title, assigneeName: item.assigneeName },
            { title: task.title, assigneeName: task.assigneeName },
          ),
      )
    ) {
      continue;
    }
    const person = matchedUser(task.assigneeName);

    const item = await ActionItem.findOneAndUpdate(
      { meetingId: meeting._id, dedupeKey },
      {
        $setOnInsert: {
          meetingId: meeting._id,
          ownerId: meeting.ownerId,
          title: task.title,
          description: task.description,
          assigneeName: task.assigneeName || person?.name,
          assigneeUserId: person?._id,
          deadline: task.deadline ?? null,
          deadlineText: task.deadlineText,
          priority: task.priority,
          dependencies: task.dependencies,
          context: task.context,
          sourceSpeaker: task.sourceSpeaker,
          sourceTimestamp: task.sourceTimestamp,
          source: 'ai',
          status: task.status || 'todo',
          confidence: task.confidence ?? null,
          suggested: Boolean(task.suggested),
          dedupeKey,
          createdBy: new Types.ObjectId(actorId),
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    if (item) {
      createdCount++;
      existingKeys.add(dedupeKey);
      createdItems.push(item);
      emitToMeeting(meetingId, 'action-item:created', { task: item });

      if (person && String(person._id) !== actorId) {
        await createNotification({
          userId: String(person._id),
          type: 'task_assigned',
          title: 'New action item assigned to you',
          message: `${task.title}${task.deadlineText ? ` — due ${task.deadlineText}` : ''}`,
          meetingId,
          taskId: String(item._id),
        }).catch(() => undefined);
      }
    }
  }

  const allTasks = await ActionItem.find({ meetingId: meeting._id })
    .sort({ createdAt: -1 })
    .lean();

  return {
    tasks: allTasks,
    created: createdCount,
    skipped: extracted.length - createdCount,
    provider: providerName,
    model,
    error: providerError,
  };
}

/* ------------------------------------------------------------------ */
/* Chat                                                                */
/* ------------------------------------------------------------------ */

function selectRelevantSegments(
  segments: AnalysisSegment[],
  query: string,
  limit = 70,
): AnalysisSegment[] {
  if (segments.length <= limit) return segments;
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);
  if (!tokens.length) return segments.slice(-limit);
  const scored = segments.map((segment) => {
    const text = segment.text.toLowerCase();
    let score = 0;
    for (const token of tokens) if (text.includes(token)) score++;
    return { segment, score };
  });
  const relevant = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit - 10)
    .map((s) => s.segment);
  const recent = segments.slice(-10);
  const map = new Map<string, AnalysisSegment>();
  for (const s of [...relevant, ...recent]) map.set(String(s.id || s.startTime), s);
  return [...map.values()].sort((a, b) => a.startTime - b.startTime);
}

function validateCitations(
  raw: any[],
  segments: AnalysisSegment[],
  extra: { meetingId?: string; meetingTitle?: string } = {},
): ChatCitation[] {
  const byId = new Map(segments.map((s) => [String(s.id), s]));
  const result: ChatCitation[] = [];
  for (const citation of Array.isArray(raw) ? raw : []) {
    const id = asString(citation?.segmentId, 60);
    let segment = id ? byId.get(id) : undefined;
    const timestamp = asTimestamp(citation?.timestamp);
    if (!segment && timestamp !== undefined) {
      segment = segments.find((s) => Math.abs(s.startTime - timestamp) <= 2.5);
    }
    if (!segment) continue;

    let quote = asString(citation?.quote, 500);
    if (!quote) {
      quote = segment.text.slice(0, 300);
    } else {
      const normalizedQuote = quote.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
      const normalizedText = segment.text.toLowerCase().replace(/[^a-z0-9 ]/g, '');
      if (!normalizedText.includes(normalizedQuote)) {
        // Keep the citation but anchor it to the real transcript text.
        quote = segment.text.slice(0, 300);
      }
    }

    if (result.some((c) => c.segmentId === String(segment!.id))) continue;
    result.push({
      segmentId: String(segment.id),
      timestamp: Math.round(segment.startTime),
      speaker: segment.speaker,
      quote,
      ...extra,
    });
    if (result.length >= 6) break;
  }
  return result;
}

export async function askMeetingQuestion(input: {
  meetingId?: string;
  userId: string;
  message: string;
  scope: 'meeting' | 'cross-meeting';
  history?: { role: 'user' | 'assistant'; content: string }[];
}) {
  const provider = getLLMProvider();
  if (!provider && !env.ALLOW_HEURISTIC_AI) aiUnavailable();

  let citations: ChatCitation[] = [];
  let answer = '';
  let usedProvider = 'retrieval';
  let model = 'local-retrieval';
  let meetingTitle = '';
  let segments: AnalysisSegment[] = [];

  if (input.scope === 'meeting') {
    if (!input.meetingId) throw new HttpError(400, 'meetingId is required');
    const meeting = await loadMeeting(input.meetingId);
    meetingTitle = meeting.title;
    segments = await buildAnalysisSegments(input.meetingId);
    if (!segments.length) {
      throw new HttpError(422, 'This meeting does not have a transcript yet.', 'NO_TRANSCRIPT');
    }

    await MeetingChatMessage.create({
      meetingId: meeting._id,
      userId: input.userId,
      scope: 'meeting',
      role: 'user',
      content: input.message,
    });

    const asker = await User.findById(input.userId).select('name').lean();
    let ragAnswer: Awaited<ReturnType<typeof answerMeetingQuestionWithRag>> = null;
    try {
      ragAnswer = await answerMeetingQuestionWithRag({
        meetingId: input.meetingId,
        meetingTitle,
        question: input.message,
        segments,
        history: input.history,
        askerName: asker?.name,
      });
    } catch (err) {
      logger.warn('LangChain.js RAG chat failed, falling back to transcript retrieval', err);
    }

    if (ragAnswer) {
      answer = ragAnswer.answer;
      citations = ragAnswer.citations;
      usedProvider = 'gemini-rag';
      model = ragAnswer.model;
    } else {
      const summary = await MeetingSummary.findOne({ meetingId: meeting._id }).lean();
      const tasks = await ActionItem.find({ meetingId: meeting._id })
        .select('title assigneeName deadline status priority')
        .limit(50)
        .lean();
      const relevant = selectRelevantSegments(segments, input.message);

      if (provider) {
        usedProvider = provider.id;
        model = provider.model;
        const context = `MEETING: ${meeting.title}
DATE: ${(meeting.startedAt || meeting.createdAt).toISOString()}
SUMMARY: ${summary?.executiveSummary || 'No generated summary.'}
DECISIONS: ${JSON.stringify(summary?.decisions?.map((d) => d.text) || [])}
OPEN QUESTIONS: ${JSON.stringify(summary?.unresolvedQuestions || [])}
ACTION ITEMS: ${JSON.stringify(
          tasks.map((t) => ({ title: t.title, assignee: t.assigneeName, status: t.status, due: t.deadlineText })),
        )}

TRANSCRIPT (timestamp, speaker, text):
${buildTranscriptText(relevant, { withIds: true, maxChars: 30_000 })}`;

        const historyText = (input.history || [])
          .slice(-6)
          .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
          .join('\n');

        try {
          const raw = await provider.complete({
            system: CHAT_SYSTEM,
            user: `${context}\n\nCONVERSATION SO FAR:\n${historyText || '(none)'}\n\nQUESTION: ${input.message}`,
            json: true,
            maxTokens: 1200,
            temperature: 0.1,
          });
          const parsed = parseJson<any>(raw);
          answer = asString(parsed?.answer, 6000);
          citations = validateCitations(parsed?.citations, segments, {
            meetingId: input.meetingId,
            meetingTitle,
          });
          if (!answer) throw new ProviderError('openai', 'AI returned an empty answer');
        } catch (err) {
          logger.warn('LLM chat failed, falling back to retrieval', err);
          const fallback = answerHeuristic(input.message, segments);
          answer = fallback.answer;
          citations = fallback.citations.map((c) => ({ ...c, meetingId: input.meetingId, meetingTitle }));
          usedProvider = 'retrieval';
          model = 'local-retrieval';
        }
      } else {
        const fallback = answerHeuristic(input.message, segments);
        answer = fallback.answer;
        citations = fallback.citations.map((c) => ({ ...c, meetingId: input.meetingId, meetingTitle }));
      }
    }

    citations = citations.map((c) => ({ ...c, meetingId: input.meetingId, meetingTitle }));

    const assistantMessage = await MeetingChatMessage.create({
      meetingId: meeting._id,
      userId: input.userId,
      scope: 'meeting',
      role: 'assistant',
      content: answer,
      citations,
      provider: usedProvider,
      model,
    });

    return { message: assistantMessage, provider: usedProvider, model };
  }

  // Cross-meeting search/chat
  const meetings = await Meeting.find({
    $or: [{ ownerId: input.userId }, { 'participants.user': input.userId }],
    deletedAt: null,
  })
    .select('_id title')
    .limit(200)
    .lean();

  if (!meetings.length) {
    throw new HttpError(422, 'You have no meetings to search yet.', 'NO_MEETINGS');
  }
  const meetingIds = meetings.map((m) => m._id);
  const titleMap = new Map(meetings.map((m) => [String(m._id), m.title]));

  const queryTokens = input.message
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 3)
    .slice(0, 6);

  let found = await TranscriptSegment.find({
    meetingId: { $in: meetingIds },
    isFinal: true,
    $text: { $search: input.message },
  })
    .sort({ score: { $meta: 'textScore' } })
    .limit(24)
    .lean();

  if (!found.length && queryTokens.length) {
    found = await TranscriptSegment.find({
      meetingId: { $in: meetingIds },
      isFinal: true,
      $or: queryTokens.map((t) => ({
        text: { $regex: t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' },
      })),
    })
      .sort({ startTime: 1 })
      .limit(24)
      .lean();
  }

  const crossSegments: (AnalysisSegment & { meetingTitle?: string })[] = found.map((s) => ({
    id: String(s._id),
    text: s.text,
    speaker: s.speakerId,
    startTime: s.startTime,
    endTime: s.endTime,
    meetingTitle: titleMap.get(String(s.meetingId)),
  }));

  if (provider && crossSegments.length) {
    usedProvider = provider.id;
    model = provider.model;
    const context = crossSegments
      .map(
        (s) =>
          `[meeting: ${s.meetingTitle}] [${formatTimestamp(s.startTime)}] ${s.speaker}: ${s.text}`,
      )
      .join('\n');
    try {
      const raw = await provider.complete({
        system: CHAT_SYSTEM,
        user: `QUESTION: ${input.message}\n\nCROSS-MEETING CONTEXT:\n${context}`,
        json: true,
        maxTokens: 1200,
      });
      const parsed = parseJson<any>(raw);
      answer = asString(parsed?.answer, 6000);
      const rawCitations = Array.isArray(parsed?.citations) ? parsed.citations : [];
      citations = rawCitations
        .map((c: any) => {
          const title = asString(c?.meetingTitle, 200);
          const match = crossSegments.find(
            (s) =>
              (title && s.meetingTitle === title) ||
              Math.abs(s.startTime - (asTimestamp(c?.timestamp) ?? -99)) <= 2.5,
          );
          if (!match) return null;
          return {
            segmentId: match.id,
            timestamp: Math.round(match.startTime),
            speaker: match.speaker,
            quote: match.text.slice(0, 300),
            meetingTitle: match.meetingTitle,
          } as ChatCitation;
        })
        .filter(Boolean)
        .slice(0, 6) as ChatCitation[];
    } catch {
      const fallback = answerHeuristic(input.message, crossSegments);
      answer = fallback.answer;
      citations = fallback.citations;
      usedProvider = 'retrieval';
    }
  } else if (crossSegments.length) {
    const fallback = answerHeuristic(input.message, crossSegments);
    answer = fallback.answer;
    citations = fallback.citations;
  } else {
    answer =
      'I could not find that in your meetings. Try broader keywords or check that the meetings were transcribed.';
    citations = [];
  }

  const assistantMessage = await MeetingChatMessage.create({
    meetingId: undefined,
    userId: input.userId,
    scope: 'cross-meeting',
    role: 'assistant',
    content: answer,
    citations,
    provider: usedProvider,
    model,
  });

  return { message: assistantMessage, provider: usedProvider, model };
}

/* ------------------------------------------------------------------ */
/* Insights                                                            */
/* ------------------------------------------------------------------ */

export async function generateInsightsNow(meetingId: string) {
  const meeting = await loadMeeting(meetingId);
  const segments = await requireAnalysisSegments(meetingId);
  const [summaryDoc, taskCount] = await Promise.all([
    MeetingSummary.findOne({ meetingId: meeting._id }).lean(),
    ActionItem.countDocuments({ meetingId: meeting._id, status: { $ne: 'cancelled' } }),
  ]);

  const summaryPayload: SummaryPayload | null = summaryDoc
    ? normalizeSummary(summaryDoc)
    : summarizeHeuristic(segments);

  const base = insightsHeuristic({
    summary: summaryPayload,
    segments,
    taskCount,
    decisions: summaryDoc?.decisions?.length ?? summaryPayload.decisions.length,
    openQuestions: summaryDoc?.unresolvedQuestions?.length ?? summaryPayload.unresolvedQuestions.length,
  });

  const provider = getLLMProvider();
  let result: InsightPayload = base;
  let providerName = 'heuristic';
  let model = 'local-extractive';

  if (provider) {
    providerName = provider.id;
    model = provider.model;
    try {
      const raw = await provider.complete({
        system: INSIGHTS_SYSTEM,
        user: `MEETING: ${meeting.title}\nSUMMARY: ${summaryPayload.executiveSummary}\n\nTRANSCRIPT:\n${buildTranscriptText(segments, { maxChars: 24_000 })}`,
        json: true,
        maxTokens: 1600,
      });
      const parsed = parseJson<any>(raw);
      result = {
        ...base,
        topics: asStringArray(parsed?.topics, 12, 100).length
          ? asStringArray(parsed?.topics, 12, 100)
          : base.topics,
        decisions: asStringArray(parsed?.decisions, 15).length
          ? asStringArray(parsed?.decisions, 15)
          : base.decisions,
        risks: asStringArray(parsed?.risks, 10).length
          ? asStringArray(parsed?.risks, 10)
          : base.risks,
        blockers: asStringArray(parsed?.blockers, 10).length
          ? asStringArray(parsed?.blockers, 10)
          : base.blockers,
        openQuestions: asStringArray(parsed?.openQuestions, 10).length
          ? asStringArray(parsed?.openQuestions, 10)
          : base.openQuestions,
        recommendations: asStringArray(parsed?.recommendations, 10).length
          ? asStringArray(parsed?.recommendations, 10)
          : base.recommendations,
      };
    } catch (err) {
      logger.warn('LLM insights failed, using heuristic insights', err);
      providerName = 'heuristic';
      model = 'local-extractive';
    }
  } else if (!env.ALLOW_HEURISTIC_AI) {
    aiUnavailable();
  }

  await Meeting.updateOne(
    { _id: meeting._id },
    { $set: { 'ai.insightsGeneratedAt': new Date() } },
  );

  return {
    insights: result,
    provider: providerName,
    model,
    estimated: true,
    note: 'Effectiveness indicators are deterministic estimates derived from transcript structure, not judgements of participants.',
    generatedAt: new Date(),
  };
}

/* ------------------------------------------------------------------ */
/* Follow-up email, agenda, comparison                                 */
/* ------------------------------------------------------------------ */

export async function generateFollowUpEmail(meetingId: string) {
  const meeting = await loadMeeting(meetingId);
  const [summaryDoc, tasks, participantUsers] = await Promise.all([
    MeetingSummary.findOne({ meetingId: meeting._id }).lean(),
    ActionItem.find({ meetingId: meeting._id, status: { $ne: 'cancelled' } })
      .select('title assigneeName deadline deadlineText priority status')
      .limit(30)
      .lean(),
    User.find({
      _id: {
        $in: [String(meeting.ownerId), ...meeting.participants.map((p) => String(p.user))],
      },
    })
      .select('name')
      .lean(),
  ]);

  let summary: SummaryPayload | null = summaryDoc ? normalizeSummary(summaryDoc) : null;
  if (!summary) {
    const segments = await buildAnalysisSegments(meetingId, { limit: 1000 });
    summary = segments.length ? summarizeHeuristic(segments) : null;
  }

  const recipients = participantUsers.map((u) => u.name);
  const fallback = followUpEmailHeuristic({
    meetingTitle: meeting.title,
    summary,
    tasks,
    recipients,
  });

  const provider = getLLMProvider();
  if (provider) {
    try {
      const raw = await provider.complete({
        system: FOLLOWUP_SYSTEM,
        user: JSON.stringify({
          meeting: meeting.title,
          date: meeting.startedAt,
          summary,
          actionItems: tasks,
          recipients,
        }).slice(0, 30_000),
        json: true,
        maxTokens: 1400,
      });
      const parsed = parseJson<any>(raw);
      const subject = asString(parsed?.subject, 200) || fallback.subject;
      const body = asString(parsed?.body, 8000) || fallback.body;
      return { subject, body, provider: provider.id, model: provider.model, format: 'plain' };
    } catch (err) {
      logger.warn('LLM follow-up failed, using template', err);
    }
  }

  return {
    subject: fallback.subject,
    body: fallback.body,
    provider: 'heuristic',
    model: 'template',
    format: 'plain',
  };
}

export async function generateAgenda(meetingId: string, context?: string) {
  const meeting = await loadMeeting(meetingId);
  const [summaryDoc, pendingTasks] = await Promise.all([
    MeetingSummary.findOne({ meetingId: meeting._id }).lean(),
    ActionItem.find({ meetingId: meeting._id, status: { $in: ['todo', 'in_progress'] } })
      .select('title assigneeName priority deadlineText')
      .limit(20)
      .lean(),
  ]);
  const summary = summaryDoc ? normalizeSummary(summaryDoc) : null;

  const fallback = agendaHeuristic({
    title: meeting.title,
    topics: summary?.topics || [],
    openQuestions: summary?.unresolvedQuestions || [],
    pendingTasks,
  });

  const provider = getLLMProvider();
  if (provider) {
    try {
      const raw = await provider.complete({
        system: AGENDA_SYSTEM,
        user: JSON.stringify({
          meeting: meeting.title,
          summary,
          pendingTasks,
          additionalContext: context || null,
        }).slice(0, 24_000),
        maxTokens: 1000,
      });
      return { agenda: raw.trim().slice(0, 8000), provider: provider.id, model: provider.model };
    } catch (err) {
      logger.warn('LLM agenda failed, using template', err);
    }
  }

  return { agenda: fallback, provider: 'heuristic', model: 'template' };
}

export async function compareMeetings(meetingIds: string[]) {
  if (!Array.isArray(meetingIds) || meetingIds.length !== 2) {
    throw new HttpError(400, 'Provide exactly two meeting ids to compare');
  }
  const meetings = await Meeting.find({ _id: { $in: meetingIds } }).lean();
  if (meetings.length !== 2) throw notFound('One or both meetings were not found');

  const summaries = await MeetingSummary.find({ meetingId: { $in: meetingIds } }).lean();
  const tasks = await ActionItem.find({ meetingId: { $in: meetingIds } }).lean();
  const summaryMap = new Map(summaries.map((s) => [String(s.meetingId), normalizeSummary(s)]));

  const entries = meetings.map((m) => {
    const summary = summaryMap.get(String(m._id));
    return {
      meetingId: String(m._id),
      title: m.title,
      date: m.startedAt || m.createdAt,
      durationMinutes: Math.round((m.durationMs || 0) / 60000),
      topics: summary?.topics || [],
      decisionCount: summary?.decisions.length || 0,
      openQuestionCount: summary?.unresolvedQuestions.length || 0,
      taskCount: tasks.filter((t) => String(t.meetingId) === String(m._id)).length,
      completedTasks: tasks.filter(
        (t) => String(t.meetingId) === String(m._id) && t.status === 'done',
      ).length,
    };
  });

  const [a, b] = entries;
  const topicSetA = new Set(a.topics.map((t) => t.toLowerCase()));
  const topicSetB = new Set(b.topics.map((t) => t.toLowerCase()));

  return {
    meetings: entries,
    sharedTopics: a.topics.filter((t) => topicSetB.has(t.toLowerCase())),
    uniqueToFirst: a.topics.filter((t) => !topicSetB.has(t.toLowerCase())),
    uniqueToSecond: b.topics.filter((t) => !topicSetA.has(t.toLowerCase())),
    note: 'Comparison is limited to stored summaries, topics and action items. Meetings without a generated summary appear with empty topics.',
  };
}

export async function findDuplicateTaskSuggestions(ownerId: string, title: string, excludeId?: string) {
  const tasks = await ActionItem.find({
    ownerId,
    _id: { $ne: excludeId },
    status: { $ne: 'cancelled' },
  })
    .select('title meetingId status deadline')
    .limit(200)
    .lean();

  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2);

  const base = new Set(normalize(title));
  if (!base.size) return [];

  return tasks
    .map((task) => {
      const other = new Set(normalize(task.title));
      let shared = 0;
      for (const t of base) if (other.has(t)) shared++;
      const score = shared / (base.size + other.size - shared);
      return { task, score };
    })
    .filter((entry) => entry.score >= 0.55)
    .sort((x, y) => y.score - x.score)
    .slice(0, 5)
    .map((entry) => ({ ...entry.task, similarity: Number(entry.score.toFixed(2)) }));
}

export function aiStatus() {
  return {
    llm: llmStatus(),
    rag: ragStatus(),
    heuristicAllowed: env.ALLOW_HEURISTIC_AI,
    chunking: { maxCharsPerChunk: 10_000, overlapSegments: 2 },
  };
}
