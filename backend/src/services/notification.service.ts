import { Notification, NotificationType } from '../models/Notification';
import { User } from '../models/User';
import { emitToUser } from '../sockets/registry';
import { escapeEmailHtml, sendMail } from './email.service';
import { env } from '../config/env';
import { logger } from '../utils/logger';

interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  meetingId?: string;
  taskId?: string;
  data?: Record<string, unknown>;
}

export async function createNotification(input: CreateNotificationInput) {
  const notification = await Notification.create({
    userId: input.userId,
    type: input.type,
    title: input.title,
    message: input.message,
    meetingId: input.meetingId,
    taskId: input.taskId,
    data: input.data,
  });

  emitToUser(input.userId, 'notification:new', {
    id: String(notification._id),
    type: notification.type,
    title: notification.title,
    message: notification.message,
    meetingId: notification.meetingId,
    createdAt: notification.createdAt,
    readAt: null,
  });

  notifyByEmail(String(notification._id), input).catch((err) =>
    logger.error('Notification email failed', err),
  );
  return notification;
}

async function notifyByEmail(notificationId: string, input: CreateNotificationInput) {
  if (!env.emailConfigured) return;
  const user = await User.findById(input.userId).select('email name preferences');
  if (!user || !user.preferences?.emailNotifications) return;
  const url = input.meetingId && input.type !== 'meeting_invitation'
    ? `${env.FRONTEND_URL}/meetings/${encodeURIComponent(input.meetingId)}`
    : `${env.FRONTEND_URL}/${input.taskId ? 'tasks' : 'notifications'}`;
  const result = await sendMail({
    to: user.email,
    subject: input.title,
    html: `<p>Hi ${escapeEmailHtml(user.name)},</p><p>${escapeEmailHtml(input.message)}</p><p><a href="${escapeEmailHtml(url)}">Open MeetEase</a></p><p style="color:#64748B">— MeetEase</p>`,
  });
  if (result.sent) {
    await Notification.updateOne({ _id: notificationId }, { emailSentAt: new Date() });
  }
}
