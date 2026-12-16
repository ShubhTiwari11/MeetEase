import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { loadMeeting, requireMeetingRole } from '../middleware/meetingAccess';
import { validate } from '../middleware/validate';
import { aiLimiter, uploadLimiter } from '../middleware/rateLimit';
import * as controller from '../controllers/meeting.controller';
import {
  bulkDeleteMeetingsSchema,
  createMeetingSchema,
  inviteSchema,
  listMeetingsSchema,
  shareSummarySchema,
  updateMeetingSchema,
} from '../validators/meeting.validator';
import {
  agendaSchema,
  chatSchema,
  editTranscriptSchema,
  generateSummarySchema,
  speakerRenameSchema,
  updateSummarySchema,
} from '../validators/ai.validator';

const router = Router();

router.use(requireAuth);

/* ------------------------------- Meetings ------------------------------- */
router.post('/', validate(createMeetingSchema), controller.create);
router.get('/', validate(listMeetingsSchema, 'query'), controller.list);

// Must be registered before the generic `/:id` handlers.
router.post('/bulk-delete', validate(bulkDeleteMeetingsSchema), controller.bulkRemove);

router.get('/:id', loadMeeting, controller.detail);
router.patch(
  '/:id',
  loadMeeting,
  requireMeetingRole('editor'),
  validate(updateMeetingSchema),
  controller.update,
);
router.delete('/:id', loadMeeting, requireMeetingRole('owner'), controller.remove);
router.post('/:id/restore', loadMeeting, requireMeetingRole('owner'), controller.restore);
router.delete(
  '/:id/permanent',
  loadMeeting,
  requireMeetingRole('owner'),
  controller.permanentRemove,
);

router.post('/:id/start', loadMeeting, requireMeetingRole('editor'), controller.start);
router.post('/:id/stop', loadMeeting, requireMeetingRole('editor'), controller.stop);

router.post(
  '/:id/recording',
  loadMeeting,
  requireMeetingRole('editor'),
  uploadLimiter,
  ...controller.uploadRecordingHandler,
);
router.get('/:id/recording/download', loadMeeting, controller.downloadRecording);
router.delete('/:id/recording', loadMeeting, requireMeetingRole('owner'), controller.deleteRecording);

router.get('/:id/context', loadMeeting, controller.context);
router.get('/:id/analytics', loadMeeting, controller.analyticsHandler);

/* ------------------------------ Transcript ------------------------------ */
router.get('/:id/transcript', loadMeeting, controller.getTranscript);
router.get('/:id/transcript/export', loadMeeting, controller.exportTranscript);
router.patch(
  '/:id/transcript/:segmentId',
  loadMeeting,
  requireMeetingRole('editor'),
  validate(editTranscriptSchema),
  controller.editTranscriptSegment,
);
router.delete(
  '/:id/transcript/:segmentId',
  loadMeeting,
  requireMeetingRole('editor'),
  controller.deleteTranscriptSegment,
);
router.patch(
  '/:id/speakers/:speakerId',
  loadMeeting,
  requireMeetingRole('editor'),
  validate(speakerRenameSchema),
  controller.renameSpeaker,
);

/* -------------------------------- Summary ------------------------------- */
router.get('/:id/summary', loadMeeting, controller.getSummary);
router.post(
  '/:id/summary',
  loadMeeting,
  requireMeetingRole('editor'),
  aiLimiter,
  validate(generateSummarySchema),
  controller.generateSummary,
);
router.patch(
  '/:id/summary',
  loadMeeting,
  requireMeetingRole('editor'),
  validate(updateSummarySchema),
  controller.editSummary,
);
router.delete(
  '/:id/summary',
  loadMeeting,
  requireMeetingRole('editor'),
  controller.deleteSummary,
);
router.post(
  '/:id/summary/restore',
  loadMeeting,
  requireMeetingRole('editor'),
  controller.restoreSummary,
);
router.get('/:id/summary/export', loadMeeting, controller.exportSummary);

/* ---------------------------------- AI ---------------------------------- */
router.post(
  '/:id/ai/tasks',
  loadMeeting,
  requireMeetingRole('editor'),
  aiLimiter,
  controller.generateSummaryTasks,
);
router.post(
  '/:id/ai/tasks/queue',
  loadMeeting,
  requireMeetingRole('editor'),
  aiLimiter,
  controller.queueExtractTasks,
);
router.post(
  '/:id/ai/chat',
  loadMeeting,
  aiLimiter,
  validate(chatSchema),
  controller.chat,
);
router.get('/:id/ai/chat', loadMeeting, controller.chatHistory);
router.post('/:id/ai/insights', loadMeeting, aiLimiter, controller.insights);
router.post('/:id/ai/follow-up', loadMeeting, aiLimiter, controller.followUpEmail);
router.post(
  '/:id/ai/agenda',
  loadMeeting,
  aiLimiter,
  validate(agendaSchema),
  controller.agenda,
);
router.post(
  '/:id/ai/title',
  loadMeeting,
  requireMeetingRole('editor'),
  aiLimiter,
  controller.generateTitle,
);

/* -------------------------------- Sharing ------------------------------- */
router.get('/:id/participants', loadMeeting, controller.participants);
router.post(
  '/:id/invitations',
  loadMeeting,
  requireMeetingRole('owner'),
  validate(inviteSchema),
  controller.invite,
);
router.post(
  '/:id/share-summary',
  loadMeeting,
  requireMeetingRole('owner'),
  validate(shareSummarySchema),
  controller.shareSummary,
);
router.delete(
  '/:id/invitations/:invitationId',
  loadMeeting,
  requireMeetingRole('owner'),
  controller.revokeInvite,
);
router.delete(
  '/:id/participants/:userId',
  loadMeeting,
  requireMeetingRole('owner'),
  controller.removeParticipantHandler,
);
router.patch(
  '/:id/participants/:userId',
  loadMeeting,
  requireMeetingRole('owner'),
  controller.updateParticipant,
);

/* --------------------------------- Tasks -------------------------------- */
router.get('/:id/tasks', loadMeeting, controller.meetingTasks);

export default router;
