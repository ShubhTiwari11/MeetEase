import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../utils/logger';

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!env.emailConfigured) return null;
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
  return transporter;
}

export interface MailResult {
  sent: boolean;
  reason?: string;
}

const wrapper = (title: string, body: string, cta?: { label: string; url: string }) => `
<!doctype html><html><body style="margin:0;background:#10121B;font-family:Inter,Arial,sans-serif;color:#F8FAFC;padding:32px">
  <div style="max-width:560px;margin:0 auto;background:#171A26;border:1px solid #2A3040;border-radius:16px;padding:32px">
    <div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#8B5CF6;font-weight:600">MeetEase</div>
    <h1 style="font-size:22px;margin:16px 0 12px">${title}</h1>
    <div style="color:#94A3B8;font-size:14px;line-height:1.7">${body}</div>
    ${
      cta
        ? `<a href="${cta.url}" style="display:inline-block;margin-top:24px;background:#8B5CF6;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-size:14px;font-weight:600">${cta.label}</a>`
        : ''
    }
    <p style="color:#64748B;font-size:12px;margin-top:28px">You are receiving this because of your MeetEase notifications settings.</p>
  </div>
</body></html>`;

export async function sendMail(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
}): Promise<MailResult> {
  const tx = getTransporter();
  if (!tx) {
    logger.info(`[email:dev] Would send "${opts.subject}" to ${opts.to} (SMTP not configured)`);
    return { sent: false, reason: 'SMTP is not configured' };
  }
  try {
    await tx.sendMail({ from: env.EMAIL_FROM, ...opts });
    return { sent: true };
  } catch (err) {
    logger.error('Email delivery failed', err);
    return { sent: false, reason: 'Email delivery failed' };
  }
}

export function sendPasswordResetEmail(to: string, name: string, resetUrl: string) {
  return sendMail({
    to,
    subject: 'Reset your MeetEase password',
    html: wrapper(
      `Hi ${name}, reset your password`,
      'We received a request to reset your password. This link expires in 60 minutes. If this was not you, you can safely ignore this email.',
      { label: 'Reset password', url: resetUrl },
    ),
  });
}

export function sendInvitationEmail(opts: {
  to: string;
  inviterName: string;
  meetingTitle: string;
  permission: string;
  url: string;
  expiresAt: Date;
}) {
  return sendMail({
    to: opts.to,
    subject: `${opts.inviterName} invited you to "${opts.meetingTitle}"`,
    html: wrapper(
      `You're invited to a meeting`,
      `<strong>${opts.inviterName}</strong> shared <strong>${opts.meetingTitle}</strong> with you as <strong>${opts.permission}</strong>.
       This invitation expires on ${opts.expiresAt.toUTCString()}.`,
      { label: 'Open meeting', url: opts.url },
    ),
  });
}

export function sendSummaryEmail(opts: {
  to: string;
  inviterName: string;
  meetingTitle: string;
  url: string;
  expiresAt: Date;
}) {
  return sendMail({
    to: opts.to,
    subject: `${opts.inviterName} shared a summary of "${opts.meetingTitle}"`,
    html: wrapper(
      'A meeting summary was shared with you',
      `<strong>${opts.inviterName}</strong> shared the summary and action items from <strong>${opts.meetingTitle}</strong>.
       The link expires on ${opts.expiresAt.toUTCString()} and does not include the transcript or recording.`,
      { label: 'Read the summary', url: opts.url },
    ),
  });
}

export function sendDeadlineEmail(opts: {
  to: string;
  name: string;
  taskTitle: string;
  deadline: string;
  meetingTitle?: string;
  url: string;
}) {
  return sendMail({
    to: opts.to,
    subject: `Reminder: "${opts.taskTitle}" is due ${opts.deadline}`,
    html: wrapper(
      'Action item reminder',
      `Hi ${opts.name}, your task <strong>${opts.taskTitle}</strong> is due <strong>${opts.deadline}</strong>.
       ${opts.meetingTitle ? `It came from <strong>${opts.meetingTitle}</strong>.` : ''}`,
      { label: 'Review task', url: opts.url },
    ),
  });
}
