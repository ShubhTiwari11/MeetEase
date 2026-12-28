import { Types } from 'mongoose';
import { Meeting } from '../models/Meeting';
import { MeetingRagChunk } from '../models/MeetingRagChunk';
import { Speaker, SPEAKER_COLORS } from '../models/Speaker';
import { TranscriptSegment, TranscriptSource } from '../models/TranscriptSegment';
import { AnalysisSegment, AnalysisSegmentPart } from './ai/types';
import { collapseDuplicateWords, normalizeText, wordCount } from '../utils/text';
import { HttpError, notFound } from '../utils/httpError';
import { fallbackSpeakerName } from '../utils/speaker';
import {
  isTaskContinuationFragment,
  joinTaskContinuation,
  looksLikeTaskAssignment,
} from '../utils/taskText';

const SOURCE_ORDER: Record<string, number> = {
  mic: 0,
  system: 1,
  'browser-speech': 2,
  upload: 3,
  mock: 4,
};

function hashCode(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

/** Deterministically creates/reuses a speaker record for a meeting. */
export async function ensureSpeaker(
  meetingId: string | Types.ObjectId,
  speakerId: string,
): Promise<{ displayName: string; color: string; isUnknown: boolean }> {
  const existing = await Speaker.findOne({ meetingId, speakerId }).lean();
  if (existing) {
    return {
      displayName: existing.displayName,
      color: existing.color,
      isUnknown: existing.isUnknown,
    };
  }

  const count = await Speaker.countDocuments({ meetingId });
  const isBrowser = speakerId.startsWith('browser-speech');
  // Keeps speaker identity separate from capture source, but when diarization
  // is not available (local Whisper) we label by source honestly rather than
  // inventing "Speaker 2" as a person identity. Unknown ids get a numbered
  // label so the UI never shows a bare "Unknown speaker".
  const fallback = fallbackSpeakerName(speakerId);
  const baseName = isBrowser
    ? 'Microphone (browser)'
    : fallback === 'Speaker'
      ? `Speaker ${count + 1}`
      : fallback;
  const displayName = baseName;
  const isUnknown = ![
    'Microphone',
    'Meeting audio',
    'Microphone (browser)',
    'Imported audio',
    'Demo audio',
  ].includes(displayName);
  const color = SPEAKER_COLORS[hashCode(speakerId) % SPEAKER_COLORS.length];

  const speaker = await Speaker.findOneAndUpdate(
    { meetingId, speakerId },
    {
      $setOnInsert: {
        meetingId,
        speakerId,
        displayName,
        color,
        isUnknown,
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();

  return {
    displayName: speaker?.displayName ?? displayName,
    color: speaker?.color ?? color,
    isUnknown: speaker?.isUnknown ?? false,
  };
}

export interface PersistSegmentInput {
  meetingId: string;
  speakerId: string;
  text: string;
  startTime: number;
  endTime: number;
  confidence?: number | null;
  source: TranscriptSource;
  segmentKey?: string;
  isFinal?: boolean;
}

/**
 * Persists a finalized segment exactly once (unique meetingId+segmentKey).
 * Returns the stored document and whether it was newly created.
 */
export async function persistSegment(input: PersistSegmentInput) {
  const text = normalizeText(input.text);
  if (!text) return { created: false, segment: null };

  const start = Math.max(0, input.startTime);
  const end = Math.max(start, input.endTime || start + 0.5);
  const key =
    input.segmentKey ||
    `${input.source}:${start.toFixed(2)}:${hashCode(text)}`;

  const sequence = Math.round(start * 1000) * 10 + (SOURCE_ORDER[input.source] ?? 0);
  const speaker = await ensureSpeaker(input.meetingId, input.speakerId);

  const existing = await TranscriptSegment.findOne({
    meetingId: input.meetingId,
    segmentKey: key,
  });
  if (existing) return { created: false, segment: existing };

  const segment = await TranscriptSegment.create({
    meetingId: input.meetingId,
    speakerId: input.speakerId,
    text,
    startTime: start,
    endTime: end,
    confidence: input.confidence ?? null,
    source: input.source,
    isFinal: true,
    segmentKey: key,
    sequence,
  });

  const words = wordCount(text);
  await Meeting.updateOne(
    { _id: input.meetingId },
    {
      $inc: { 'stats.segmentCount': 1, 'stats.wordCount': words },
      $set: { lastActivityAt: new Date() },
    },
  );

  await Speaker.updateOne(
    { meetingId: input.meetingId, speakerId: input.speakerId },
    {
      $inc: { segmentCount: 1, totalSpeakingMs: Math.round((end - start) * 1000) },
      $setOnInsert: {
        displayName: speaker.displayName,
        color: speaker.color,
        isUnknown: speaker.isUnknown,
      },
    },
    { upsert: true },
  );

  const speakerCount = await Speaker.countDocuments({ meetingId: input.meetingId });
  await Meeting.updateOne({ _id: input.meetingId }, { $set: { 'stats.speakerCount': speakerCount } });

  return { created: true, segment };
}

export async function getSegments(
  meetingId: string,
  options: {
    speakerId?: string;
    search?: string;
    limit?: number;
    skip?: number;
    ascending?: boolean;
    finalOnly?: boolean;
  } = {},
) {
  const filter: Record<string, unknown> = { meetingId };
  if (options.speakerId) filter.speakerId = options.speakerId;
  if (options.finalOnly !== false) filter.isFinal = true;
  if (options.search) {
    filter.$text = { $search: options.search };
  }
  const query = TranscriptSegment.find(filter)
    .sort(options.ascending === false ? { startTime: -1, sequence: -1 } : { startTime: 1, sequence: 1 })
    .limit(Math.min(options.limit ?? 5000, 5000))
    .skip(options.skip ?? 0);
  return query.lean();
}

export async function getSpeakers(meetingId: string) {
  return Speaker.find({ meetingId }).sort({ createdAt: 1 }).lean();
}

export async function buildAnalysisSegments(
  meetingId: string,
  options: { limit?: number } = {},
): Promise<AnalysisSegment[]> {
  const [segments, speakers] = await Promise.all([
    TranscriptSegment.find({ meetingId, isFinal: true })
      .sort({ startTime: 1, sequence: 1 })
      .limit(options.limit ?? 5000)
      .lean(),
    Speaker.find({ meetingId }).lean(),
  ]);
  const names = new Map(speakers.map((s) => [s.speakerId, s.displayName]));
  const mapped = segments.map((s) => ({
    id: String(s._id),
    text: s.text,
    speaker: names.get(s.speakerId) || fallbackSpeakerName(s.speakerId),
    startTime: s.startTime,
    endTime: s.endTime,
  }));
  return mergeAnalysisSegments(mapped);
}

/**
 * ASR emits segments at acoustic boundaries, not sentence boundaries, so
 * "Neha will test the app by" and "Saturday." arrive separately. Merging
 * adjacent, unfinished same-speaker segments keeps each assignment, owner and
 * deadline together for summaries, action items and chat. Displayed transcripts
 * are unaffected.
 */
const UNFINISHED_TAIL_RE =
  /\b(a|an|the|to|of|and|or|for|with|by|on|in|at|from|our|their|my|your|this|that|will|would|should|could|must|can|needs?|has|have)\s*[.,;:!?-]*\s*$/i;

export function mergeAnalysisSegments(segments: AnalysisSegment[]): AnalysisSegment[] {
  const merged: AnalysisSegment[] = [];
  for (const segment of segments) {
    // Analysis text (unlike the displayed transcript) is cleaned of obvious
    // accidental duplicate words before it reaches summaries or an LLM.
    const cleanedText = collapseDuplicateWords(segment.text);
    const current: AnalysisSegment =
      cleanedText === segment.text ? segment : { ...segment, text: cleanedText };
    const last = merged[merged.length - 1];
    const gap = current.startTime - (last?.endTime ?? 0);
    const lastText = last?.text || '';
    const endsWithEllipsis = /(?:\.{2,}|…)\s*$/.test(lastText.trim());
    // "10 a." is a truncated "a.m.", not a trailing article. Treating it as an
    // unfinished sentence used to chain the closing remark onto the meeting
    // schedule, which then contaminated every downstream section.
    const endsWithTruncatedClock = /\b\d{1,2}(?::\d{2})?\s*[ap]\.\s*$/i.test(lastText.trim());
    const trailingConnector = !endsWithTruncatedClock && UNFINISHED_TAIL_RE.test(lastText.trim());
    const endsSentence = /[.!?]["')\]]*\s*$/.test(lastText);
    const lastEndsSentence = endsSentence && !endsWithEllipsis && !trailingConnector;
    // ASR sometimes inserts a full stop mid-sentence. A following segment that
    // starts lowercase, or that follows a trailing article/preposition/ellipsis,
    // is a continuation, so keep the assignment and deadline attached.
    const startsLower = /^[a-z]/.test(current.text.trim());
    // A subjectless noun phrase with a deadline ("Database testing by
    // Saturday.") after an assignment fragment is the same task, not a new
    // one. Only the last sentence of the previous segment is considered, so a
    // continuation can never borrow an owner from an unrelated earlier task.
    const lastSentence = lastText.split(/(?<=[.!?])\s+/).filter(Boolean).pop() || lastText;
    // Never fold a new deadline into a task that already has one: the two
    // deadlines may belong to different pieces of work.
    const lastSentenceHasDeadline =
      /\b(?:by|before|due(?:\s+on)?|until)\s+[^.,;!?]+/i.test(lastSentence);
    const taskContinuation =
      Boolean(last) &&
      last!.speaker === current.speaker &&
      last!.text.length + current.text.length < 1600 &&
      gap <= 1.5 &&
      lastEndsSentence &&
      !lastSentenceHasDeadline &&
      looksLikeTaskAssignment(lastSentence) &&
      isTaskContinuationFragment(current.text);
    const continues =
      Boolean(last) &&
      last!.speaker === current.speaker &&
      last!.text.length + current.text.length < 1600 &&
      gap <= 1.5 &&
      ((!lastEndsSentence || startsLower) || taskContinuation);
    if (continues) {
      let base = last!.text;
      if (endsWithEllipsis || trailingConnector) {
        base = base.replace(/(?:\.{2,}|…)\s*$/, '').trimEnd();
      } else if (lastEndsSentence) {
        base = base.replace(/[.!?]["')\]]*\s*$/, '');
      }
      // Whisper sometimes duplicates the boundary word ("finalise the" + "the
      // launch checklist"). Drop the overlap so merged sentences read naturally.
      const nextWords = current.text.trim().split(/\s+/);
      let guard = 0;
      while (nextWords.length > 1 && guard < 3) {
        const tail = base.trim().split(/\s+/).pop()?.toLowerCase();
        if (!tail || nextWords[0].toLowerCase() !== tail) break;
        nextWords.shift();
        guard += 1;
      }
      if (!last!.parts?.length) {
        last!.parts = [
          {
            text: last!.text,
            startTime: last!.startTime,
            endTime: last!.endTime,
          },
        ];
      }
      last!.parts.push({
        text: current.text,
        startTime: current.startTime,
        endTime: current.endTime,
      });
      last!.text = taskContinuation
        ? joinTaskContinuation(base, nextWords.join(' '))
        : `${base} ${nextWords.join(' ')}`;
      last!.text = last!.text.replace(/\s+/g, ' ').trim();
      last!.endTime = Math.max(last!.endTime, current.endTime);
    } else {
      merged.push({
        ...current,
        parts: current.parts?.length
          ? current.parts
          : [{ text: current.text, startTime: current.startTime, endTime: current.endTime }],
      });
    }
  }
  return merged;
}

function normalizedWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Finds the real transcript timestamp supporting a sentence/phrase inside an
 * analysis segment. If the segment was merged from several transcript
 * segments, the phrase is located in its original constituent part; otherwise
 * the segment's own startTime is returned. Timestamps are never interpolated
 * or invented.
 */
export function estimateTimestampForText(
  segment: AnalysisSegment,
  text: string,
  _charOffset?: number,
): number {
  const start = segment.startTime;
  const normalizedQuery = normalizedWords(text).slice(0, 5).join(' ');
  const parts = segment.parts?.length
    ? segment.parts
    : [{ text: segment.text, startTime: segment.startTime, endTime: segment.endTime }];

  if (normalizedQuery) {
    for (const part of parts) {
      const partWords = normalizedWords(part.text);
      if (!partWords.length) continue;
      const partJoined = partWords.join(' ');
      const queryWords = normalizedQuery.split(' ');
      // Match the longest prefix of the query that exists in this part so a
      // sentence spanning two parts still anchors to the part where it starts.
      let matchedAt = -1;
      for (let length = queryWords.length; length >= 1; length--) {
        const prefix = queryWords.slice(0, length).join(' ');
        const index = partJoined.indexOf(prefix);
        if (index === -1) continue;
        // Only accept short single-word matches if they are not too common.
        if (length === 1 && prefix.length < 5) continue;
        const wordsBefore = partJoined.slice(0, index).trim();
        matchedAt = wordsBefore ? wordsBefore.split(/\s+/).length : 0;
        break;
      }
      if (matchedAt === -1) continue;
      // Cite the constituent transcript segment's real start time. We never
      // synthesise a fractional time that does not exist in the transcript.
      return part.startTime;
    }
  }

  // A paraphrase may not share a verbatim prefix with any part. Pick the part
  // with the strongest content-word overlap so timestamps stay grounded to the
  // line that actually contains the idea.
  const queryWords = normalizedWords(text).filter((word) => word.length > 2);
  if (queryWords.length && parts.length > 1) {
    let bestPart: AnalysisSegmentPart | undefined;
    let bestScore = 0;
    let secondScore = 0;
    for (const part of parts) {
      const partWords = new Set(normalizedWords(part.text));
      let score = 0;
      for (const word of queryWords) if (partWords.has(word)) score += 1;
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        bestPart = part;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }
    const needed = Math.min(2, queryWords.length);
    if (bestPart && bestScore >= needed && bestScore > secondScore) {
      return bestPart.startTime;
    }
  }
  return start;
}

export async function updateSegment(
  meetingId: string,
  segmentId: string,
  userId: string,
  input: { text?: string; speakerId?: string },
) {
  const segment = await TranscriptSegment.findOne({ _id: segmentId, meetingId });
  if (!segment) throw notFound('Transcript segment not found');

  if (input.text !== undefined) {
    const text = normalizeText(input.text);
    if (!text) throw new HttpError(422, 'Transcript text cannot be empty');
    segment.text = text;
  }
  if (input.speakerId !== undefined) {
    await ensureSpeaker(meetingId, input.speakerId);
    segment.speakerId = input.speakerId;
  }
  segment.editedAt = new Date();
  segment.editedBy = new Types.ObjectId(userId);
  await segment.save();
  await MeetingRagChunk.deleteMany({ meetingId });
  return segment;
}

export async function deleteSegment(meetingId: string, segmentId: string) {
  const result = await TranscriptSegment.findOneAndDelete({ _id: segmentId, meetingId });
  if (!result) throw notFound('Transcript segment not found');
  await Meeting.updateOne(
    { _id: meetingId },
    { $inc: { 'stats.segmentCount': -1, 'stats.wordCount': -wordCount(result.text) } },
  );
  await Speaker.updateOne(
    { meetingId, speakerId: result.speakerId },
    {
      $inc: {
        segmentCount: -1,
        totalSpeakingMs: -Math.round((result.endTime - result.startTime) * 1000),
      },
    },
  );
  await MeetingRagChunk.deleteMany({ meetingId });
}

export async function renameSpeaker(meetingId: string, speakerId: string, displayName: string) {
  const speaker = await Speaker.findOneAndUpdate(
    { meetingId, speakerId },
    { displayName, isUnknown: false },
    { returnDocument: 'after' },
  );
  if (!speaker) throw notFound('Speaker not found');
  await MeetingRagChunk.deleteMany({ meetingId });
  return speaker;
}
