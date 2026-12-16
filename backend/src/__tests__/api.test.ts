import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

let mongo: MongoMemoryServer;
let app: Express;

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const unique = () => `${Date.now()}${Math.floor(Math.random() * 10_000)}`;

interface Account {
  token: string;
  user: { id: string; email: string; name: string };
  agent: ReturnType<typeof request.agent>;
}

async function register(name: string): Promise<Account> {
  const agent = request.agent(app);
  const email = `user-${unique()}@example.com`;
  const res = await agent
    .post('/api/auth/register')
    .send({ name, email, password: 'Password123!' })
    .expect(201);
  return { token: res.body.data.accessToken, user: res.body.data.user, agent };
}

async function waitForSummary(token: string, meetingId: string, timeoutMs = 15_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await request(app)
      .get(`/api/meetings/${meetingId}/summary`)
      .set(auth(token))
      .expect(200);
    if (res.body.data.status === 'ready' || res.body.data.status === 'failed') return res.body.data;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Summary generation timed out');
}

beforeAll(async () => {
  // Keep the integration suite deterministic and offline: use the labelled
  // heuristic analyser instead of calling a real Gemini endpoint.
  process.env.LLM_PROVIDER = 'heuristic';
  process.env.GEMINI_API_KEY = '';
  process.env.STT_PROVIDER = 'openai';
  process.env.OPENAI_API_KEY = '';
  process.env.EMAIL_PROVIDER = 'smtp';
  process.env.SMTP_HOST = '';
  mongo = await MongoMemoryServer.create({ instance: { dbName: 'meetease_test' } });
  await mongoose.connect(mongo.getUri(), { dbName: 'meetease_test' });
  const { createApp } = await import('../app');
  app = createApp();
}, 120_000);

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await mongo.stop();
});

describe('health and auth', () => {
  it('reports feature configuration honestly', async () => {
    const res = await request(app).get('/api/health').expect(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.features.speech).toHaveProperty('configured');
    expect(res.body.data.features.llm).toHaveProperty('configured');
    const { speech } = res.body.data.features;
    // Local Whisper is optional and model binaries are absent on a clean checkout.
    expect(speech.provider).toBe(speech.configured ? 'whisper' : 'openai');
    expect(['gemini', 'ollama', 'heuristic']).toContain(res.body.data.features.llm.provider);
  });

  it('registers, returns the current user and rotates refresh tokens', async () => {
    const agent = request.agent(app);
    const email = `auth-${unique()}@example.com`;
    const registerRes = await agent
      .post('/api/auth/register')
      .send({ name: 'Auth User', email, password: 'Password123!' })
      .expect(201);

    const token = registerRes.body.data.accessToken;
    expect(token).toBeTruthy();
    expect(registerRes.body.data.user.passwordHash).toBeUndefined();

    const me = await request(app).get('/api/auth/me').set(auth(token)).expect(200);
    expect(me.body.data.user.email).toBe(email);

    const refreshed = await agent.post('/api/auth/refresh').expect(200);
    expect(refreshed.body.data.accessToken).toBeTruthy();
    expect(refreshed.body.data.accessToken).not.toBe(token);

    // The rotated token still works, proving the refresh cookie rotated.
    await agent.post('/api/auth/refresh').expect(200);
    await agent.post('/api/auth/logout').expect(200);
    await agent.post('/api/auth/refresh').expect(401);
  });

  it('rejects duplicate registration and bad credentials', async () => {
    const agent = request.agent(app);
    const email = `dup-${unique()}@example.com`;
    await agent
      .post('/api/auth/register')
      .send({ name: 'Dup', email, password: 'Password123!' })
      .expect(201);
    const conflict = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Dup', email, password: 'Password123!' })
      .expect(409);
    expect(conflict.body.success).toBe(false);
    await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'WrongPassword1!' })
      .expect(401);
  });
});

describe('meeting lifecycle, transcript and AI', () => {
  let owner: Account;
  let meetingId: string;

  beforeAll(async () => {
    owner = await register('Owner User');
    const res = await request(app)
      .post('/api/meetings')
      .set(auth(owner.token))
      .send({ title: 'Launch Planning Review', tags: ['launch', 'pricing'] })
      .expect(201);
    meetingId = res.body.data.meeting._id;
  });

  it('creates a meeting that starts as scheduled', async () => {
    const res = await request(app)
      .get(`/api/meetings/${meetingId}`)
      .set(auth(owner.token))
      .expect(200);
    expect(res.body.data.meeting.status).toBe('scheduled');
    expect(res.body.data.role).toBe('owner');
    expect(res.body.data.capabilities.canRecord).toBe(true);
  });

  it('starts recording, stores real transcript segments, stops and analyses them', async () => {
    await request(app)
      .post(`/api/meetings/${meetingId}/start`)
      .set(auth(owner.token))
      .expect(200);

    const { persistSegment } = await import('../services/transcript.service');
    const lines = [
      'We need to lock the launch date. I propose November 20.',
      'Engineering agrees, provided the billing retry fix lands by November 15.',
      'Ravi will own the billing fix and post daily updates.',
      'Elena will update the launch email and remove the analytics claim by Monday.',
      'Decision: launch moves to November 20. We still need to decide on beta invitations.',
      'Open question: should we invite existing beta users to the webinar?',
    ];
    for (let i = 0; i < lines.length; i++) {
      await persistSegment({
        meetingId,
        speakerId: i % 2 === 0 ? 'mic-0' : 'mic-1',
        text: lines[i],
        startTime: i * 10,
        endTime: i * 10 + 8,
        confidence: 0.95,
        source: 'mic',
        segmentKey: `test:${i}`,
      });
    }

    const transcript = await request(app)
      .get(`/api/meetings/${meetingId}/transcript`)
      .set(auth(owner.token))
      .expect(200);
    expect(transcript.body.data.segments).toHaveLength(lines.length);
    expect(transcript.body.data.speakers.length).toBe(2);
    // Speaker identity must be a stable display label, never the raw source id.
    expect(
      transcript.body.data.segments.every((segment: any) => !/^mic-\d+$/.test(segment.speakerName || '')),
    ).toBe(true);
    expect(
      transcript.body.data.speakers.every((speaker: any) =>
        /^(Speaker \d+|Microphone|Microphone \(.*\)|Meeting audio|Unknown speaker)$/.test(speaker.displayName),
      ),
    ).toBe(true);

    await request(app)
      .post(`/api/meetings/${meetingId}/stop`)
      .set(auth(owner.token))
      .send({ durationMs: 60_000, channels: ['mic'] })
      .expect(200);

    const summary = await waitForSummary(owner.token, meetingId);
    expect(summary.status).toBe('ready');
    expect(summary.summary).toBeTruthy();
    expect(summary.summary.meetingId).toBe(meetingId);
    // Analysis provider must be labelled honestly (Gemini, Ollama or heuristic).
    expect(['gemini', 'heuristic', 'ollama']).toContain(summary.provider);
    const executive = summary.summary.executiveSummary as string;
    expect(executive.length).toBeGreaterThan(20);
    // Short meeting => condensed summary, not a transcript dump.
    expect(executive.length).toBeLessThan(900);
    expect(executive.split(/(?<=[.!?])\s+/).length).toBeLessThanOrEqual(3);
    for (const point of summary.summary.keyTakeaways as string[]) {
      expect(executive.toLowerCase()).not.toContain(point.toLowerCase());
    }
    // Two distinct source IDs were stored; labels are honest (no fake diarization).
    expect((summary.summary.speakers as string[]).length).toBeGreaterThanOrEqual(1);
  }, 40_000);

  it('extracts action items synchronously and supports task workflow', async () => {
    const extract = await request(app)
      .post(`/api/meetings/${meetingId}/ai/tasks`)
      .set(auth(owner.token))
      .send({})
      .expect(200);
    expect(extract.body.data.tasks.length).toBeGreaterThan(0);
    const extractedTasks = extract.body.data.tasks as any[];
    // Real owners come from named people; capture/diarization labels are never owners.
    expect(extractedTasks.some((task) => task.assigneeName === 'Ravi')).toBe(true);
    expect(extractedTasks.some((task) => task.assigneeName === 'Elena')).toBe(true);
    expect(
      extractedTasks.every(
        (task) => !task.assigneeName || !/^(speaker\s*\d+|microphone|unknown speaker)$/i.test(task.assigneeName),
      ),
    ).toBe(true);
    // The "by Monday" phrase must be preserved as evidence of the deadline.
    expect(extractedTasks.some((task) => /monday/i.test(task.deadlineText || ''))).toBe(true);

    const created = await request(app)
      .post('/api/tasks')
      .set(auth(owner.token))
      .send({ meetingId, title: 'Prepare launch checklist', priority: 'high' })
      .expect(201);
    const taskId = created.body.data.task._id;

    const listed = await request(app)
      .get('/api/tasks?status=open')
      .set(auth(owner.token))
      .expect(200);
    expect(listed.body.data.tasks.some((t: any) => t._id === taskId)).toBe(true);

    const done = await request(app)
      .patch(`/api/tasks/${taskId}`)
      .set(auth(owner.token))
      .send({ status: 'done' })
      .expect(200);
    expect(done.body.data.task.status).toBe('done');
    expect(done.body.data.task.completedAt).toBeTruthy();

    // Manual assignee correction: can set a new owner and clear it completely.
    const reassigned = await request(app)
      .patch(`/api/tasks/${taskId}`)
      .set(auth(owner.token))
      .send({ assigneeName: 'Asha' })
      .expect(200);
    expect(reassigned.body.data.task.assigneeName).toBe('Asha');
    const unassigned = await request(app)
      .patch(`/api/tasks/${taskId}`)
      .set(auth(owner.token))
      .send({ assigneeName: '' })
      .expect(200);
    expect(unassigned.body.data.task.assigneeName || '').toBe('');
    expect(unassigned.body.data.task.assigneeUserId).toBeUndefined();

    const counts = await request(app)
      .get('/api/tasks/summary')
      .set(auth(owner.token))
      .expect(200);
    expect(counts.body.data.completed).toBeGreaterThanOrEqual(1);
  });

  it('answers meeting questions with transcript citations', async () => {
    const res = await request(app)
      .post(`/api/meetings/${meetingId}/ai/chat`)
      .set(auth(owner.token))
      .send({ message: 'When is the launch and who owns the billing fix?' })
      .expect(200);
    expect(res.body.data.message.content.length).toBeGreaterThan(10);
    expect(Array.isArray(res.body.data.message.citations)).toBe(true);
  });

  it('exports transcript and summary artefacts', async () => {
    const srt = await request(app)
      .get(`/api/meetings/${meetingId}/transcript/export?format=srt`)
      .set(auth(owner.token))
      .expect(200);
    expect(srt.text).toContain('-->');

    const markdown = await request(app)
      .get(`/api/meetings/${meetingId}/summary/export?format=md`)
      .set(auth(owner.token))
      .expect(200);
    expect(markdown.text).toContain('Executive summary');
  });

  it('computes dashboard analytics from stored data', async () => {
    const res = await request(app)
      .get('/api/analytics/dashboard')
      .set(auth(owner.token))
      .expect(200);
    expect(res.body.data.stats.totalMeetings).toBeGreaterThanOrEqual(1);
    expect(res.body.data.recentMeetings.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.weeklyActivity).toHaveLength(7);
  });

  it('searches across meetings and transcripts', async () => {
    const res = await request(app)
      .get('/api/ai?q=launch')
      .set(auth(owner.token))
      .expect(200);
    expect(
      res.body.data.meetings.length + res.body.data.transcripts.length,
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('sharing and permissions', () => {
  let owner: Account;
  let viewer: Account;
  let meetingId: string;
  let inviteToken: string;

  beforeAll(async () => {
    owner = await register('Share Owner');
    viewer = await register('Share Viewer');
    const res = await request(app)
      .post('/api/meetings')
      .set(auth(owner.token))
      .send({ title: 'Shared Strategy Session' })
      .expect(201);
    meetingId = res.body.data.meeting._id;
  });

  it('invites by email and exposes a preview to the matching account', async () => {
    const invite = await request(app)
      .post(`/api/meetings/${meetingId}/invitations`)
      .set(auth(owner.token))
      .send({ email: viewer.user.email, permission: 'viewer', expiresInDays: 3 })
      .expect(201);

    expect(invite.body.data.inviteUrl).toMatch(/\/invite\//);
    inviteToken = invite.body.data.inviteUrl.split('/invite/')[1];
    expect(inviteToken).toBeTruthy();

    const preview = await request(app)
      .get(`/api/invitations/${inviteToken}`)
      .set(auth(viewer.token))
      .expect(200);
    expect(preview.body.data.canAccept).toBe(true);
    expect(preview.body.data.meeting.title).toBe('Shared Strategy Session');
  });

  it('accepts the invitation and grants read-only access', async () => {
    await request(app)
      .post(`/api/invitations/${inviteToken}/accept`)
      .set(auth(viewer.token))
      .expect(200);

    const detail = await request(app)
      .get(`/api/meetings/${meetingId}`)
      .set(auth(viewer.token))
      .expect(200);
    expect(detail.body.data.role).toBe('viewer');
    expect(detail.body.data.capabilities.canEdit).toBe(false);

    await request(app)
      .patch(`/api/meetings/${meetingId}`)
      .set(auth(viewer.token))
      .send({ title: 'Hijacked title' })
      .expect(403);

    const notifications = await request(app)
      .get('/api/notifications')
      .set(auth(viewer.token))
      .expect(200);
    expect(notifications.body.data.notifications.length).toBeGreaterThanOrEqual(1);
  });

  it('upgrades the participant to editor and allows editing', async () => {
    await request(app)
      .patch(`/api/meetings/${meetingId}/participants/${viewer.user.id}`)
      .set(auth(owner.token))
      .send({ permission: 'editor' })
      .expect(200);

    await request(app)
      .patch(`/api/meetings/${meetingId}`)
      .set(auth(viewer.token))
      .send({ title: 'Shared Strategy Session v2' })
      .expect(200);

    const participants = await request(app)
      .get(`/api/meetings/${meetingId}/participants`)
      .set(auth(owner.token))
      .expect(200);
    expect(participants.body.data.participants).toHaveLength(2);
  });

  it('prevents unrelated users from accessing the meeting', async () => {
    const stranger = await register('Stranger');
    await request(app)
      .get(`/api/meetings/${meetingId}`)
      .set(auth(stranger.token))
      .expect(404);
  });

  it('creates a public summary-only link that never exposes the transcript', async () => {
    const { MeetingSummary } = await import('../models/MeetingSummary');
    const { ActionItem } = await import('../models/ActionItem');
    await MeetingSummary.create({
      meetingId,
      status: 'ready',
      executiveSummary: 'The team agreed the launch is on track.',
      discussionPoints: [{ topic: 'Launch date', details: 'November 20 was confirmed.' }],
      decisions: [{ text: 'Launch on November 20.' }],
      unresolvedQuestions: ['Who owns the webinar?'],
      topics: ['Launch'],
    });
    await ActionItem.create({
      meetingId,
      ownerId: owner.user.id,
      createdBy: owner.user.id,
      title: 'Send the launch deck',
      assigneeName: 'Asha',
      priority: 'high',
      status: 'todo',
      deadlineText: 'Friday',
    });

    const share = await request(app)
      .post(`/api/meetings/${meetingId}/share-summary`)
      .set(auth(owner.token))
      .send({ email: 'summary-recipient@example.com' })
      .expect(201);

    expect(share.body.data.shareUrl).toContain('/summary/');
    expect(share.body.data.summaryUrl).toBe(share.body.data.shareUrl);
    expect(share.body.data.invitation.email).toBe('summary-recipient@example.com');
    // Email is disabled in this test, so the link is returned
    // for manual delivery instead of pretending an email was sent.
    expect(share.body.data.emailSent).toBe(false);
    expect(share.body.data.emailStatus).toBe('not_configured');
    const token = share.body.data.shareUrl.split('/summary/')[1];
    expect(token.startsWith('sm_')).toBe(true);

    // The public endpoint needs no authentication at all.
    const publicRes = await request(app).get(`/api/public/summary/${token}`).expect(200);
    expect(publicRes.body.data.meeting.title).toContain('Shared Strategy Session');
    expect(publicRes.body.data.summary.executiveSummary).toContain('launch is on track');
    expect(publicRes.body.data.tasks[0].title).toBe('Send the launch deck');
    expect(publicRes.body.data.tasks[0].assigneeName).toBe('Asha');

    const raw = JSON.stringify(publicRes.body.data);
    expect(raw).not.toContain('transcript');
    expect(raw).not.toContain(owner.user.email.toLowerCase());
    expect(raw).not.toContain(viewer.user.email.toLowerCase());
    expect(raw).not.toContain('summary-recipient@example.com');
    expect(publicRes.body.data.meeting).not.toHaveProperty('recording');

    // A summary link can never be redeemed as a full meeting invitation.
    await request(app)
      .post(`/api/invitations/${token}/accept`)
      .set(auth(viewer.token))
      .expect(404);
    await request(app)
      .get(`/api/invitations/${token}`)
      .set(auth(viewer.token))
      .expect(404);

    // Revoking the link immediately disables public access.
    await request(app)
      .delete(`/api/meetings/${meetingId}/invitations/${share.body.data.invitation.id}`)
      .set(auth(owner.token))
      .expect(200);
    await request(app).get(`/api/public/summary/${token}`).expect(403);
  });
});

describe('folders and preferences', () => {
  it('creates folders and updates preferences', async () => {
    const account = await register('Folder User');
    const folder = await request(app)
      .post('/api/folders')
      .set(auth(account.token))
      .send({ name: 'Customer calls', color: '#38BDF8' })
      .expect(201);
    expect(folder.body.data.folder.name).toBe('Customer calls');

    await request(app)
      .put('/api/auth/me/preferences')
      .set(auth(account.token))
      .send({ theme: 'light', autoSummarize: false })
      .expect(200);

    const me = await request(app)
      .get('/api/auth/me')
      .set(auth(account.token))
      .expect(200);
    expect(me.body.data.user.preferences.theme).toBe('light');
    expect(me.body.data.user.preferences.autoSummarize).toBe(false);

    await request(app)
      .delete(`/api/folders/${folder.body.data.folder._id}`)
      .set(auth(account.token))
      .expect(204);
  });
});
