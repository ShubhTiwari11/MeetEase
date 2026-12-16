import type {
  AiStatus,
  ApiEnvelope,
  ApiErrorShape,
  AuthResponse,
  ChatMessage,
  DashboardData,
  EmailStatus,
  Folder,
  HealthData,
  InsightsData,
  Invitation,
  InvitationPreview,
  Meeting,
  MeetingAnalytics,
  MeetingContextData,
  MeetingDetailBundle,
  MeetingRole,
  NotificationItem,
  Participant,
  PublicSummaryLink,
  SearchResults,
  Segment,
  SessionInfo,
  Speaker,
  Summary,
  Task,
  User,
} from './types';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, error: ApiErrorShape) {
    super(error.message || 'Request failed');
    this.name = 'ApiError';
    this.status = status;
    this.code = error.code || 'ERROR';
    this.details = error.details;
  }
}

const BASE = '/api';
let accessToken: string | null = null;
let refreshPromise: Promise<AuthResponse | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

function notifyAuthExpired() {
  accessToken = null;
  window.dispatchEvent(new CustomEvent('meetease:auth-expired'));
}

function buildQuery(params?: Record<string, unknown>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

async function parseError(res: Response): Promise<ApiError> {
  let payload: { error?: ApiErrorShape } | null = null;
  try {
    payload = (await res.json()) as { error?: ApiErrorShape };
  } catch {
    // non-JSON error body (e.g. proxy failure)
  }
  return new ApiError(res.status, {
    code: payload?.error?.code || `HTTP_${res.status}`,
    message:
      payload?.error?.message ||
      (res.status === 0
        ? 'Unable to reach the API.'
        : `Request failed with status ${res.status}.`),
    details: payload?.error?.details,
  });
}

interface RequestOptions extends RequestInit {
  auth?: boolean;
  retry?: boolean;
  raw?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { auth = true, retry = true, raw = false, headers, ...rest } = options;
  const finalHeaders = new Headers(headers);
  if (!(rest.body instanceof FormData) && rest.body !== undefined) {
    finalHeaders.set('Content-Type', 'application/json');
  }
  if (auth && accessToken) finalHeaders.set('Authorization', `Bearer ${accessToken}`);

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...rest,
      headers: finalHeaders,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(0, {
      code: 'NETWORK_ERROR',
      message: 'Cannot reach the MeetEase API. Is the backend running?',
    });
  }

  if (res.status === 401 && auth && retry && !path.startsWith('/auth/refresh')) {
    const refreshed = await refreshSession();
    if (refreshed) return request<T>(path, { ...options, retry: false });
    notifyAuthExpired();
  }

  if (res.status === 401 && auth) notifyAuthExpired();

  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  if (raw) return res as T;

  const json = (await res.json()) as ApiEnvelope<T>;
  return json.data;
}

export async function refreshSession(): Promise<AuthResponse | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) return null;
      const json = (await res.json()) as ApiEnvelope<AuthResponse>;
      accessToken = json.data.accessToken;
      return json.data;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function download(path: string): Promise<{ blob: Blob; filename: string }> {
  const res = await request<Response>(path, { raw: true });
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return { blob, filename: match?.[1] || 'meetease-export' };
}

export const api = {
  /* ------------------------------- auth ------------------------------- */
  register(body: { name: string; email: string; password: string }) {
    return request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
      auth: false,
    });
  },
  login(body: { email: string; password: string }) {
    return request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
      auth: false,
    });
  },
  async logout() {
    try {
      await request<{ message: string }>('/auth/logout', { method: 'POST', auth: false });
    } finally {
      accessToken = null;
    }
  },
  refresh: refreshSession,
  me() {
    return request<{ user: User }>('/auth/me').then((d) => d.user);
  },
  updateMe(body: { name?: string; email?: string; avatar?: string }) {
    return request<{ user: User }>('/auth/me', { method: 'PATCH', body: JSON.stringify(body) }).then(
      (d) => d.user,
    );
  },
  updatePreferences(body: Partial<User['preferences']>) {
    return request<{ user: User }>('/auth/me/preferences', {
      method: 'PUT',
      body: JSON.stringify(body),
    }).then((d) => d.user);
  },
  changePassword(body: { currentPassword: string; newPassword: string }) {
    return request<{ message: string }>('/auth/me/password', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  forgotPassword(email: string) {
    return request<{ message: string; devResetToken?: string; resetUrl?: string }>(
      '/auth/forgot-password',
      { method: 'POST', body: JSON.stringify({ email }), auth: false },
    );
  },
  resetPassword(body: { token: string; password: string }) {
    return request<{ message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(body),
      auth: false,
    });
  },
  sessions() {
    return request<{ sessions: SessionInfo[] }>('/auth/sessions').then((d) => d.sessions);
  },
  revokeSession(sessionId: string) {
    return request<{ message: string }>(`/auth/sessions/${sessionId}`, { method: 'DELETE' });
  },
  revokeOtherSessions() {
    return request<{ message: string }>('/auth/sessions', { method: 'DELETE' });
  },

  /* ------------------------------ health ------------------------------ */
  health() {
    return request<HealthData>('/health', { auth: false });
  },
  aiStatus() {
    return request<{ ai: AiStatus; speech: HealthData['features']['speech'] }>('/ai/status');
  },

  /* ----------------------------- meetings ----------------------------- */
  listMeetings(params?: Record<string, unknown>) {
    return request<{ meetings: Meeting[] }>(`/meetings${buildQuery(params)}`).then((d) => d.meetings);
  },
  createMeeting(body: { title?: string; description?: string; tags?: string[]; folderId?: string | null }) {
    return request<{ meeting: Meeting }>('/meetings', {
      method: 'POST',
      body: JSON.stringify(body),
    }).then((d) => d.meeting);
  },
  getMeeting(id: string) {
    return request<MeetingDetailBundle>(`/meetings/${id}`);
  },
  updateMeeting(id: string, body: Record<string, unknown>) {
    return request<{ meeting: Meeting }>(`/meetings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }).then((d) => d.meeting);
  },
  deleteMeeting(id: string) {
    return request<{ meeting: Meeting; message: string }>(`/meetings/${id}`, { method: 'DELETE' });
  },
  bulkDeleteMeetings(ids: string[]) {
    return request<{ deleted: string[]; count: number; message: string }>('/meetings/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  },
  restoreMeeting(id: string) {
    return request<{ meeting: Meeting }>(`/meetings/${id}/restore`, { method: 'POST' });
  },
  permanentyDeleteMeeting(id: string) {
    return request<void>(`/meetings/${id}/permanent`, { method: 'DELETE' });
  },
  startMeeting(id: string) {
    return request<{ meeting: Meeting }>(`/meetings/${id}/start`, { method: 'POST' }).then(
      (d) => d.meeting,
    );
  },
  stopMeeting(id: string, body: { durationMs?: number; channels?: string[] }) {
    return request<{ meeting: Meeting; summaryStatus: string }>(`/meetings/${id}/stop`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  uploadRecording(id: string, file: Blob, meta: { durationMs?: number; channels?: string[] }) {
    const form = new FormData();
    form.append('audio', file, `recording.${file.type.includes('ogg') ? 'ogg' : 'webm'}`);
    if (meta.durationMs) form.append('durationMs', String(meta.durationMs));
    form.append('channels', JSON.stringify(meta.channels || []));
    return request<{ recording: Meeting['recording'] }>(`/meetings/${id}/recording`, {
      method: 'POST',
      body: form,
    });
  },
  downloadRecording(id: string) {
    return download(`/meetings/${id}/recording/download`);
  },
  deleteRecording(id: string) {
    return request<{ message: string }>(`/meetings/${id}/recording`, { method: 'DELETE' });
  },
  meetingContext(id: string) {
    return request<MeetingContextData>(`/meetings/${id}/context`);
  },
  meetingAnalytics(id: string) {
    return request<MeetingAnalytics>(`/meetings/${id}/analytics`);
  },

  /* ---------------------------- transcript ---------------------------- */
  transcript(id: string, params?: { search?: string; speakerId?: string; limit?: number }) {
    return request<{ segments: Segment[]; speakers: Speaker[]; stats: Meeting['stats'] }>(
      `/meetings/${id}/transcript${buildQuery(params)}`,
    );
  },
  updateSegment(meetingId: string, segmentId: string, body: { text?: string; speakerId?: string }) {
    return request<{ segment: Segment }>(`/meetings/${meetingId}/transcript/${segmentId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }).then((d) => d.segment);
  },
  deleteSegment(meetingId: string, segmentId: string) {
    return request<void>(`/meetings/${meetingId}/transcript/${segmentId}`, { method: 'DELETE' });
  },
  renameSpeaker(meetingId: string, speakerId: string, displayName: string) {
    return request<{ speaker: Speaker }>(`/meetings/${meetingId}/speakers/${speakerId}`, {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    }).then((d) => d.speaker);
  },
  exportTranscript(meetingId: string, format: 'txt' | 'srt' | 'vtt' | 'json') {
    return download(`/meetings/${meetingId}/transcript/export?format=${format}`);
  },

  /* ------------------------------ summary ----------------------------- */
  getSummary(id: string) {
    return request<{
      summary: Summary | null;
      status: Meeting['ai'] extends infer _ ? import('./types').SummaryState : never;
      error: string | null;
      provider: string | null;
    }>(`/meetings/${id}/summary`);
  },
  generateSummary(id: string, regenerate = false) {
    return request<{ status: string; alreadyQueued: boolean; message: string }>(
      `/meetings/${id}/summary`,
      { method: 'POST', body: JSON.stringify({ regenerate }) },
    );
  },
  updateSummary(id: string, body: Partial<Summary>) {
    return request<{ summary: Summary }>(`/meetings/${id}/summary`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }).then((d) => d.summary);
  },
  exportSummary(id: string, format: 'md' | 'txt' | 'pdf' | 'docx') {
    return download(`/meetings/${id}/summary/export?format=${format}`);
  },
  deleteSummary(id: string) {
    return request<{ message: string }>(`/meetings/${id}/summary`, { method: 'DELETE' });
  },
  restoreSummary(id: string) {
    return request<{ summary: Summary; message: string }>(`/meetings/${id}/summary/restore`, {
      method: 'POST',
    });
  },

  /* -------------------------------- AI -------------------------------- */
  extractTasks(id: string, regenerate = false) {
    return request<{
      tasks: Task[];
      created: number;
      skipped: number;
      provider: string;
      model: string;
      error?: string;
    }>(
      `/meetings/${id}/ai/tasks`,
      { method: 'POST', body: JSON.stringify({ regenerate }) },
    );
  },
  chat(id: string, message: string, history?: Array<{ role: 'user' | 'assistant'; content: string }>) {
    return request<{ message: ChatMessage; provider: string; model: string }>(
      `/meetings/${id}/ai/chat`,
      { method: 'POST', body: JSON.stringify({ message, history }) },
    );
  },
  chatHistory(id: string) {
    return request<{ messages: ChatMessage[] }>(`/meetings/${id}/ai/chat`).then((d) => d.messages);
  },
  insights(id: string) {
    return request<InsightsData>(`/meetings/${id}/ai/insights`, { method: 'POST' });
  },
  followUpEmail(id: string) {
    return request<{ subject: string; body: string; provider: string; model: string }>(
      `/meetings/${id}/ai/follow-up`,
      { method: 'POST' },
    );
  },
  agenda(id: string, context?: string) {
    return request<{ agenda: string; provider: string; model: string }>(
      `/meetings/${id}/ai/agenda`,
      { method: 'POST', body: JSON.stringify({ context }) },
    );
  },
  generateTitle(id: string) {
    return request<{ title: string }>(`/meetings/${id}/ai/title`, { method: 'POST' }).then(
      (d) => d.title,
    );
  },
  crossChat(message: string, history?: Array<{ role: 'user' | 'assistant'; content: string }>) {
    return request<{ message: ChatMessage; provider: string; model: string }>('/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message, scope: 'cross-meeting', history }),
    });
  },
  search(q: string, limit = 8) {
    return request<SearchResults>(`/ai${buildQuery({ q, limit })}`);
  },
  compare(meetingIds: string[]) {
    return request<Record<string, unknown>>('/ai/compare', {
      method: 'POST',
      body: JSON.stringify({ meetingIds }),
    });
  },

  /* ------------------------------- tasks ------------------------------ */
  listTasks(params?: Record<string, unknown>) {
    return request<{ tasks: Task[] }>(`/tasks${buildQuery(params)}`).then((d) => d.tasks);
  },
  taskSummary() {
    return request<{ total: number; pending: number; completed: number; overdue: number; dueSoon: number }>(
      '/tasks/summary',
    );
  },
  createTask(body: Record<string, unknown>) {
    return request<{ task: Task; duplicates: Array<Partial<Task>> }>('/tasks', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  updateTask(id: string, body: Record<string, unknown>) {
    return request<{ task: Task }>(`/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }).then((d) => d.task);
  },
  deleteTask(id: string) {
    return request<{ task: Task; message: string }>(`/tasks/${id}`, { method: 'DELETE' });
  },
  restoreTask(id: string) {
    return request<{ task: Task; message: string }>(`/tasks/${id}/restore`, { method: 'POST' });
  },
  suggestDuplicateTasks(q: string) {
    return request<{ duplicates: Task[] }>(`/tasks/suggest-duplicates${buildQuery({ q })}`).then(
      (d) => d.duplicates,
    );
  },

  /* --------------------------- notifications -------------------------- */
  notifications(params?: { unread?: boolean; type?: string; limit?: number }) {
    return request<{ notifications: NotificationItem[]; unread: number }>(
      `/notifications${buildQuery({ unread: params?.unread ? 'true' : undefined, type: params?.type, limit: params?.limit })}`,
    );
  },
  unreadCount() {
    return request<{ unread: number }>('/notifications/unread-count').then((d) => d.unread);
  },
  markNotificationRead(id: string) {
    return request<{ notification: NotificationItem }>(`/notifications/${id}/read`, { method: 'POST' });
  },
  markAllNotificationsRead() {
    return request<{ updated: number }>('/notifications/read-all', { method: 'POST' });
  },
  deleteNotification(id: string) {
    return request<void>(`/notifications/${id}`, { method: 'DELETE' });
  },
  clearReadNotifications() {
    return request<{ deleted: number }>('/notifications/read', { method: 'DELETE' });
  },

  /* ------------------------------ folders ----------------------------- */
  folders() {
    return request<{ folders: Folder[] }>('/folders').then((d) => d.folders);
  },
  createFolder(body: { name: string; color?: string }) {
    return request<{ folder: Folder }>('/folders', {
      method: 'POST',
      body: JSON.stringify(body),
    }).then((d) => d.folder);
  },
  updateFolder(id: string, body: { name?: string; color?: string }) {
    return request<{ folder: Folder }>(`/folders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }).then((d) => d.folder);
  },
  deleteFolder(id: string) {
    return request<void>(`/folders/${id}`, { method: 'DELETE' });
  },

  /* ----------------------------- analytics ---------------------------- */
  dashboard() {
    return request<DashboardData>('/analytics/dashboard');
  },
  digest(params?: { from?: string; to?: string }) {
    return request<Record<string, unknown>>(`/analytics/digest${buildQuery(params)}`);
  },
  workspace() {
    return request<{
      workspace: { meetings: number; summaries: number; tasks: number; storage: { audioRetentionDays: number } };
    }>('/analytics/workspace');
  },
  regenerateInsights() {
    return request<{ queued: number; message: string }>('/analytics/insights/regenerate', {
      method: 'POST',
    });
  },

  /* ----------------------------- sharing ------------------------------ */
  participants(id: string) {
    return request<{ participants: Participant[]; invitations: Invitation[] }>(
      `/meetings/${id}/participants`,
    );
  },
  invite(id: string, body: { email?: string; userId?: string; permission?: MeetingRole; expiresInDays?: number }) {
    return request<{ invitation: Invitation; inviteUrl: string; emailSent: boolean; emailStatus: EmailStatus; expiresAt: string }>(
      `/meetings/${id}/invitations`,
      { method: 'POST', body: JSON.stringify({ ...body, permission: body.permission === 'owner' ? 'editor' : body.permission }) },
    );
  },
  shareSummary(id: string, body: { email?: string; expiresInDays?: number }) {
    return request<{
      invitation: { id: string; expiresAt: string; status: string };
      shareUrl: string;
      summaryUrl: string;
      emailSent: boolean;
      emailStatus: EmailStatus;
      expiresAt: string;
      message?: string;
    }>(`/meetings/${id}/share-summary`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  publicSummary(token: string) {
    return request<PublicSummaryLink>(`/public/summary/${token}`);
  },
  revokeInvitation(id: string, invitationId: string) {
    return request<{ invitation: Invitation }>(`/meetings/${id}/invitations/${invitationId}`, {
      method: 'DELETE',
    });
  },
  removeParticipant(id: string, userId: string) {
    return request<{ meeting: Meeting }>(`/meetings/${id}/participants/${userId}`, {
      method: 'DELETE',
    });
  },
  updateParticipant(id: string, userId: string, permission: 'viewer' | 'editor') {
    return request<{ meeting: Meeting }>(`/meetings/${id}/participants/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ permission }),
    });
  },
  invitationPreview(token: string) {
    return request<InvitationPreview>(`/invitations/${token}`);
  },
  acceptInvitation(token: string) {
    return request<{ meetingId: string; permission?: string; alreadyAccepted: boolean }>(
      `/invitations/${token}/accept`,
      { method: 'POST' },
    );
  },
};

export type Api = typeof api;
