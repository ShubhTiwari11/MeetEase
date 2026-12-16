/**
 * Development seed.
 *
 * Creates two real accounts, a folder, one completed meeting with an imported
 * transcript, and runs the SAME analysis pipeline used in production (heuristic
 * provider when no LLM key is configured) to produce the summary and action
 * items. Nothing here is injected directly into dashboard counters — every
 * number in the UI is computed from these stored documents.
 *
 * Usage: npm run seed -w backend
 * Credentials: demo@meetease.ai / DemoPass123!  (and sam@meetease.ai)
 */
import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { env } from '../config/env';
import { User } from '../models/User';
import { Meeting } from '../models/Meeting';
import { Folder } from '../models/Folder';
import { Speaker } from '../models/Speaker';
import { TranscriptSegment } from '../models/TranscriptSegment';
import { MeetingSummary } from '../models/MeetingSummary';
import { ActionItem } from '../models/ActionItem';
import { persistSegment } from '../services/transcript.service';
import { generateSummaryNow, extractTasksNow } from '../services/ai/ai.service';
import { logger } from '../utils/logger';

const DEMO_EMAIL = 'demo@meetease.ai';
const DEMO_PASSWORD = 'DemoPass123!';
const MEETING_TITLE = 'Q4 Product Launch — Weekly Sync';

interface SeedLine {
  speaker: 'A' | 'B' | 'C' | 'D';
  text: string;
  start: number;
}

const lines: SeedLine[] = [
  { speaker: 'A', start: 2, text: 'Thanks everyone for joining. Today we need to lock the launch date, confirm the pricing page copy, and agree who owns the migration checklist.' },
  { speaker: 'B', start: 14, text: 'Engineering is on track for the November 18 build. The only open risk is the billing webhook retry logic — we saw duplicate charge attempts in staging twice this week.' },
  { speaker: 'A', start: 27, text: 'Okay, that is a blocker for launch. Who can take the retry fix?' },
  { speaker: 'C', start: 34, text: 'I can own it. I will add idempotency keys and a replay test, and I need the incident logs from Sam by Thursday.' },
  { speaker: 'B', start: 43, text: 'I will export the staging logs and share them today.' },
  { speaker: 'D', start: 50, text: 'On marketing, the launch email is drafted but the hero screenshot is outdated. We should not promise team analytics until the new dashboard ships.' },
  { speaker: 'A', start: 62, text: 'Agreed. We keep the email focused on live transcription, summaries and action items. Analytics becomes the follow-up announcement.' },
  { speaker: 'D', start: 73, text: 'I will update the email copy and remove the analytics claim by Monday. Can someone review it before it goes to the list?' },
  { speaker: 'C', start: 84, text: 'I can review the technical claims, but someone from growth should review the positioning.' },
  { speaker: 'B', start: 91, text: 'Priya from growth can do that. I will send her the draft.' },
  { speaker: 'A', start: 99, text: 'Pricing: we decided last week to keep the free tier at three meetings per month. The team plan is twenty nine dollars per seat. No change today.' },
  { speaker: 'D', start: 112, text: 'The pricing page still says unlimited free meetings, so that is a mismatch. I will file a copy fix.' },
  { speaker: 'A', start: 121, text: 'Good catch. What about support readiness — do we have runbooks for failed transcripts?' },
  { speaker: 'B', start: 130, text: 'Not yet. We have runbooks for outages but not for provider degradation. I will write one covering transcription provider interruptions and the local Whisper fallback.' },
  { speaker: 'C', start: 144, text: 'Also, the meeting detail page should show which server transcription provider produced each segment. Users need to know the difference.' },
  { speaker: 'A', start: 156, text: 'Agreed, label the source everywhere. Let us make that a launch requirement, not a nice to have.' },
  { speaker: 'D', start: 165, text: 'Any objections to moving the launch to November 20 to leave a buffer for the billing fix?' },
  { speaker: 'B', start: 173, text: 'November 20 works for engineering, provided the retry fix lands by the 15th.' },
  { speaker: 'C', start: 180, text: 'I am confident about the 15th. I will post daily updates in the launch channel until it is merged.' },
  { speaker: 'A', start: 190, text: 'Then we are agreed: launch moves to November 20, billing fix by November 15, email copy by Monday, and support runbook before launch. I will send the recap and update the project timeline.' },
  { speaker: 'D', start: 205, text: 'One open question — do we invite existing beta users to the launch webinar or keep it prospect-only?' },
  { speaker: 'A', start: 214, text: 'Let us decide by Wednesday after we see the webinar capacity. I will bring a recommendation.' },
];

const names: Record<SeedLine['speaker'], string> = {
  A: 'Jordan Lee',
  B: 'Sam Okafor',
  C: 'Ravi Menon',
  D: 'Elena Rossi',
};

async function main() {
  if (env.isProduction) {
    logger.error('The demo seed can only run outside production.');
    process.exitCode = 1;
    return;
  }
  await connectDatabase();

  const existingMeeting = await Meeting.findOne({ title: MEETING_TITLE });
  if (existingMeeting) {
    logger.info('Seed data already present. Delete the demo meeting or run against a fresh database to reseed.');
    await disconnectDatabase();
    return;
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const demo = await User.findOneAndUpdate(
    { email: DEMO_EMAIL },
    {
      $setOnInsert: {
        name: 'Jordan Lee',
        email: DEMO_EMAIL,
        passwordHash,
        role: 'user',
        preferences: { theme: 'system', autoSummarize: true, language: 'en', timezone: 'UTC' },
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );

  const collaborator = await User.findOneAndUpdate(
    { email: 'sam@meetease.ai' },
    {
      $setOnInsert: {
        name: 'Sam Okafor',
        email: 'sam@meetease.ai',
        passwordHash,
        role: 'user',
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );

  const folder = await Folder.findOneAndUpdate(
    { ownerId: demo._id, name: 'Product launches' },
    { $setOnInsert: { ownerId: demo._id, name: 'Product launches', color: '#8B5CF6' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );

  const startedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const durationMs = 16 * 60 * 1000;

  const meeting = await Meeting.create({
    ownerId: demo._id,
    title: MEETING_TITLE,
    description:
      'Seeded demo meeting. The transcript below is imported sample content; the summary and action items were generated by the configured analysis pipeline.',
    status: 'recording',
    folderId: folder._id,
    tags: ['launch', 'billing', 'marketing'],
    isFavourite: true,
    startedAt,
    durationMs: 0,
    participants: [
      { user: collaborator._id, role: 'editor', joinedAt: startedAt },
    ],
    recording: { status: 'none', channels: ['mic'] },
    ai: { summaryStatus: 'none', titleGenerated: true },
  });

  // Persist the transcript through the normal service so speakers, stats and
  // activity timestamps are produced exactly as in a live session.
  for (const line of lines) {
    await persistSegment({
      meetingId: String(meeting._id),
      speakerId: `seed-${line.speaker}`,
      text: line.text,
      startTime: line.start,
      endTime: line.start + Math.min(12, Math.max(3, line.text.length / 18)),
      confidence: 0.96,
      source: 'upload',
      segmentKey: `seed:${line.speaker}:${line.start}`,
    });
  }

  await Speaker.updateMany(
    { meetingId: meeting._id },
    [
      {
        $set: {
          displayName: {
            $switch: {
              branches: (Object.keys(names) as SeedLine['speaker'][]).map((key) => ({
                case: { $eq: ['$speakerId', `seed-${key}`] },
                then: names[key],
              })),
              default: 'Speaker',
            },
          },
          isUnknown: false,
        },
      },
    ],
    { updatePipeline: true },
  );

  meeting.status = 'completed';
  meeting.endedAt = new Date(startedAt.getTime() + durationMs);
  meeting.durationMs = durationMs;
  await meeting.save();

  const summaryResult = await generateSummaryNow(String(meeting._id));
  const taskResult = await extractTasksNow(String(meeting._id), String(demo._id));

  logger.info(
    `Seeded "${meeting.title}" with ${lines.length} segments, summary via ${summaryResult.provider}, ${taskResult.created} action items.`,
  );
  logger.info(`Demo account ready: ${DEMO_EMAIL}`);
  void MeetingSummary;
  void ActionItem;
  void TranscriptSegment;

  await disconnectDatabase();
}

main().catch(async (err) => {
  logger.error('Seed failed', err);
  await disconnectDatabase().catch(() => undefined);
  process.exit(1);
});
