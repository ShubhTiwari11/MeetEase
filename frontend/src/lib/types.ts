export type ThemePreference = 'light' | 'dark' | 'system';

export interface Preferences {
  theme: ThemePreference;
  emailNotifications: boolean;
  deadlineReminders: boolean;
  autoSummarize: boolean;
  autoTranscribe: boolean;
  language: string;
  timezone: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  role: 'user' | 'admin';
  preferences: Preferences;
  createdAt: string;
}

export interface SessionInfo {
  id: string;
  current: boolean;
  userAgent?: string;
  ip?: string;
  createdAt: string;
  lastUsedAt?: string;
  expiresAt: string;
}

export type MeetingStatus = 'scheduled' | 'recording' | 'processing' | 'completed' | 'archived';
export type MeetingRole = 'owner' | 'editor' | 'viewer';
export type SummaryState = 'none' | 'processing' | 'ready' | 'failed';

export interface ParticipantUser {
  _id?: string;
  id?: string;
  name: string;
  email: string;
  avatar?: string;
}

export interface MeetingParticipant {
  user: ParticipantUser | string;
  role: 'editor' | 'viewer';
  joinedAt: string;
}

export interface Meeting {
  _id: string;
  title: string;
  description?: string;
  status: MeetingStatus;
  visibility: 'private' | 'workspace';
  startedAt?: string;
  endedAt?: string;
  durationMs: number;
  createdAt: string;
  updatedAt: string;
  lastActivityAt?: string;
  ownerId: ParticipantUser | string;
  participants: MeetingParticipant[];
  tags: string[];
  isFavourite: boolean;
  deletedAt?: string | null;
  folderId?: { _id: string; name: string; color: string } | string | null;
  recording?: {
    status: 'none' | 'recording' | 'uploaded' | 'processing' | 'failed';
    storageKey?: string;
    mimeType?: string;
    sizeBytes?: number;
    durationMs?: number;
    channels: string[];
    uploadedAt?: string;
    error?: string;
  };
  ai?: {
    summaryStatus: SummaryState;
    summaryError?: string;
    summaryGeneratedAt?: string;
    insightsGeneratedAt?: string;
    titleGenerated?: boolean;
  };
  stats: { segmentCount: number; speakerCount: number; wordCount: number };
  myRole?: MeetingRole;
  summaryPreview?: string | null;
  summaryProvider?: string | null;
  decisionCount?: number;
  openQuestionCount?: number;
  taskCount?: number;
  pendingTaskCount?: number;
  participantsCount?: number;
  hasRecording?: boolean;
  summaryStatus?: SummaryState;
  summaryError?: string | null;
}

export type TranscriptSource = 'mic' | 'system' | 'browser-speech' | 'upload' | 'mock';

export interface Speaker {
  _id: string;
  meetingId: string;
  speakerId: string;
  displayName: string;
  color: string;
  isUnknown: boolean;
  totalSpeakingMs: number;
  segmentCount: number;
}

export interface Segment {
  _id: string;
  meetingId: string;
  speakerId: string;
  text: string;
  startTime: number;
  endTime: number;
  confidence: number | null;
  source: TranscriptSource;
  isFinal: boolean;
  editedAt?: string;
  createdAt: string;
  speakerName?: string;
  speakerColor?: string;
  pending?: boolean;
}

export interface DiscussionPoint {
  topic: string;
  details: string;
  timestamp?: number;
}

export interface Decision {
  text: string;
  timestamp?: number;
}

export interface Quote {
  text: string;
  speaker?: string;
  timestamp?: number;
}

export interface Summary {
  _id: string;
  meetingId: string;
  executiveSummary: string;
  overview: string;
  discussionPoints: DiscussionPoint[];
  keyTakeaways: string[];
  decisions: Decision[];
  problems: string[];
  unresolvedQuestions: string[];
  quotes: Quote[];
  nextSteps: string[];
  followUpRecommendations: string[];
  topics: string[];
  speakers?: string[];
  provider: string;
  model: string;
  status: 'processing' | 'ready' | 'failed';
  error?: string;
  chunkCount: number;
  sourceSegmentCount: number;
  generatedAt?: string;
  editedAt?: string;
  version: number;
  deletedAt?: string | null;
}

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';

export interface Task {
  _id: string;
  meetingId?: string | { _id: string; title: string; status?: string };
  ownerId: string;
  title: string;
  description?: string;
  assigneeName?: string;
  assigneeUserId?: string | ParticipantUser;
  deadline?: string | null;
  deadlineText?: string;
  priority: TaskPriority;
  status: TaskStatus;
  dependencies: string[];
  context?: string;
  sourceSpeaker?: string;
  sourceTimestamp?: number;
  source: 'ai' | 'manual';
  confidence?: number | null;
  suggested?: boolean;
  completedAt?: string;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  similarity?: number;
}

export interface Citation {
  segmentId: string;
  timestamp: number;
  speaker: string;
  quote: string;
  meetingId?: string;
  meetingTitle?: string;
}

export interface ChatMessage {
  _id: string;
  meetingId?: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  provider?: string;
  model?: string;
  pending?: boolean;
  error?: boolean;
  createdAt: string;
}

export interface NotificationItem {
  _id: string;
  type: string;
  title: string;
  message: string;
  meetingId?: { _id: string; title: string; status: string } | string;
  taskId?: string;
  data?: Record<string, unknown>;
  readAt?: string | null;
  createdAt: string;
}

export interface Participant {
  id: string;
  name: string;
  email?: string;
  avatar?: string;
  role: MeetingRole;
  joinedAt?: string;
}

export interface Invitation {
  id: string;
  meetingId: string;
  email: string;
  invitedUser?: { _id: string; name: string; email: string; avatar?: string } | string;
  permission: 'viewer' | 'editor';
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
  acceptedAt?: string;
  inviteUrl?: string;
}

/** Public, summary-only share link. Never includes transcript or audio. */
export interface PublicSummaryLink {
  meeting: {
    title: string;
    description?: string;
    startedAt?: string;
    endedAt?: string;
    durationMs?: number;
  };
  summary: {
    executiveSummary: string;
    discussionPoints: { topic: string; details: string }[];
    decisions: { text: string }[];
    unresolvedQuestions: string[];
    problems: string[];
    keyTakeaways: string[];
    topics: string[];
    generatedAt?: string;
  } | null;
  tasks: {
    title: string;
    description?: string;
    assigneeName?: string;
    deadline?: string | null;
    deadlineText?: string;
    priority: TaskPriority;
    status: TaskStatus;
  }[];
  expiresAt: string;
}

export interface Folder {
  _id: string;
  name: string;
  color: string;
  meetingCount: number;
  createdAt: string;
}

export interface MeetingDetailBundle {
  meeting: Meeting;
  role: MeetingRole;
  capabilities: {
    canEdit: boolean;
    canRecord: boolean;
    canShare: boolean;
    canDelete: boolean;
    canManageTasks: boolean;
    canChat: boolean;
    canViewRecording: boolean;
  };
  summary: Summary | null;
  speakers: Speaker[];
  tasks: Task[];
  chatCount: number;
  stats: {
    speakers: Array<{
      speakerId: string;
      displayName: string;
      color: string;
      isUnknown: boolean;
      speakingMs: number;
      segmentCount: number;
      share: number;
    }>;
    totals: { speakerCount: number; speakingMs: number; wordCount: number; segmentCount: number };
    note: string;
  };
}

export interface DashboardData {
  stats: {
    totalMeetings: number;
    ownedMeetings: number;
    completedMeetings: number;
    recordingHours: number;
    totalActionItems: number;
    pendingTasks: number;
    completedTasks: number;
    overdueTasks: number;
    dueTodayTasks: number;
    activeMeetings: number;
    unreadNotifications: number;
    totalDecisions: number;
    openQuestions: number;
  };
  recentMeetings: Meeting[];
  upcomingDeadlines: Task[];
  weeklyActivity: Array<{ date: string; label: string; meetings: number; minutes: number }>;
  durationBuckets: Array<{ name: string; count: number }>;
  recentInsights: Array<{
    meetingId: string;
    meetingTitle: string;
    date: string;
    executiveSummary: string;
    provider: string;
    decisionCount: number;
    openQuestionCount: number;
  }>;
  topTopics: Array<{ topic: string; count: number }>;
  ai: { summariesGenerated: number; meetingsWithoutSummary: number };
}

export interface SpeechStatus {
  provider: string;
  configured: boolean;
  mode: 'server-stream' | 'unconfigured';
  supportsDiarization: boolean;
  model: string | null;
  label: string;
  mockAllowed?: boolean;
  limitation?: string;
}

export interface RagStatus {
  configured: boolean;
  framework: string;
  provider: string;
  embeddingModel: string;
  dimensions: number;
  vectorStore: string;
  splitter: string;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
}

export interface AiStatus {
  llm: {
    provider: string;
    configured: boolean;
    mode?: 'llm' | 'heuristic';
    model?: string;
    baseUrl?: string;
    reason?: string;
    label?: string;
    limitation?: string;
  };
  rag?: RagStatus;
  heuristicAllowed: boolean;
  chunking: { maxCharsPerChunk: number; overlapSegments: number };
}

export type EmailStatus = 'sent' | 'not_configured' | 'failed' | 'not_requested';

export interface HealthData {
  status: string;
  uptimeSec: number;
  environment: string;
  database: string;
  features: {
    speech: SpeechStatus;
    llm: AiStatus['llm'];
    rag?: RagStatus;
    email: { configured: boolean; provider?: 'smtp' | 'brevo' };
    storage: { driver: string; directory?: string; retentionDays: number; ephemeral?: boolean };
    jobs: { queued: number; running: number };
  };
}

export interface InsightsData {
  insights: {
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
  };
  provider: string;
  model: string;
  estimated: boolean;
  note: string;
  generatedAt: string;
}

export interface MeetingAnalytics {
  meeting: { id: string; title: string; durationMs: number };
  participation: Array<{
    speakerId: string;
    displayName: string;
    color: string;
    speakingMs: number;
    speakingMinutes: number;
    segments: number;
    words: number;
    share: number;
  }>;
  timeline: Array<{ minute: number; label: string; segments: number; words: number }>;
  sources: Array<{ source: string; count: number }>;
  totals: {
    segments: number;
    words: number;
    speakers: number;
    speakingMs: number;
    transcriptionCoverage: number | null;
  };
  note: string;
}

export interface SearchResults {
  meetings: Array<{ id: string; title: string; status: MeetingStatus; date: string; durationMs: number }>;
  transcripts: Array<{
    id: string;
    meetingId: string;
    meetingTitle: string;
    text: string;
    startTime: number;
    speakerId: string;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
    deadlineText?: string;
    assigneeName?: string;
    meetingId?: string;
  }>;
  summaries: Array<{ meetingId: string; snippet: string }>;
}

export interface MeetingContextData {
  meeting: {
    id: string;
    title: string;
    status: MeetingStatus;
    startedAt?: string;
    endedAt?: string;
    durationMs: number;
    host?: { name: string; avatar?: string };
    stats: Meeting['stats'];
    summaryStatus: SummaryState;
  };
  summary: Summary | null;
  tasks: Task[];
  recentSegments: Segment[];
  speakers: Speaker[];
  live: boolean;
  generatedAt: string;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  meta?: { page?: number; limit?: number; total?: number; totalPages?: number; hasMore?: boolean };
}

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: unknown;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export interface InvitationPreview {
  meeting: {
    id: string;
    title: string;
    description?: string;
    status: MeetingStatus;
    startedAt?: string;
    host?: { name: string; email: string; avatar?: string };
  };
  permission: 'viewer' | 'editor';
  expiresAt: string;
  alreadyParticipant: boolean;
  canAccept: boolean;
  emailRestricted: boolean;
  reason: string | null;
}
