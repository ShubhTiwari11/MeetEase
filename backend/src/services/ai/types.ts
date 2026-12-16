import { Types } from 'mongoose';

export interface AnalysisSegmentPart {
  text: string;
  startTime: number;
  endTime: number;
}

export interface AnalysisSegment {
  id?: string;
  text: string;
  speaker: string;
  startTime: number;
  endTime: number;
  /**
   * Original (unmerged) transcript segments that make up this analysis
   * segment. Lets summaries/action items cite timestamps inside a merged block
   * instead of giving every sentence the first segment's time.
   */
  parts?: AnalysisSegmentPart[];
}

export interface SummaryPayload {
  executiveSummary: string;
  overview: string;
  discussionPoints: { topic: string; details: string; timestamp?: number }[];
  keyTakeaways: string[];
  decisions: { text: string; timestamp?: number }[];
  problems: string[];
  unresolvedQuestions: string[];
  quotes: { text: string; speaker?: string; timestamp?: number }[];
  nextSteps: string[];
  followUpRecommendations: string[];
  topics: string[];
  /** Distinct speaker labels observed in the transcript (no invented identities). */
  speakers: string[];
}

export interface ExtractedTask {
  title: string;
  description?: string;
  assigneeName?: string;
  deadlineText?: string;
  deadline?: Date | null;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status?: 'todo' | 'in_progress' | 'done' | 'cancelled';
  dependencies: string[];
  context?: string;
  sourceSpeaker?: string;
  sourceTimestamp?: number;
  confidence?: number;
  /** True when the transcript phrased this as a suggestion rather than a firm commitment. */
  suggested?: boolean;
}

export interface ChatCitation {
  segmentId?: string;
  timestamp?: number;
  speaker?: string;
  quote?: string;
  meetingId?: string;
  meetingTitle?: string;
}

export interface ChatAnswer {
  answer: string;
  citations: ChatCitation[];
}

export interface InsightPayload {
  topics: string[];
  decisions: string[];
  risks: string[];
  blockers: string[];
  openQuestions: string[];
  recommendations: string[];
  effectiveness: {
    clarity: { score: number; label: string; note: string };
    actionability: { score: number; label: string; note: string };
    participation: { score: number | null; label: string; note: string };
  };
}

export interface TranscriptLike {
  meetingId: Types.ObjectId | string;
  title: string;
  segments: AnalysisSegment[];
  durationMs?: number;
}

export const PRIORITY_ORDER: Record<string, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};
