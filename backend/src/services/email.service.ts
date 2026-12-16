import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../utils/logger';

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10_000,
  });
  return transporter;
}

export type MailResult =
  | { sent: true; status: 'sent' }
  | { sent: false; status: 'not_configured' | 'failed' };

export function escapeEmailHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const wrapper = (title: string, body: string, cta?: { label: string; url: string }) => `
<!doctype html><html><body style="margin:0;background:#10121B;font-family:Inter,Arial,sans-serif;color:#F8FAFC;padding:32px">
  <div style="max-width:560px;margin:0 auto;background:#171A26;border:1px solid #2A3040;border-radius:16px;padding:32px">
    <div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#8B5CF6;font-weight:600">MeetEase</div>
    <h1 style="font-size:22px;margin:16px 0 12px">${escapeEmailHtml(title)}</h1>
    <div style="color:#94A3B8;font-size:14px;line-height:1.7">${body}</div>
    ${
      cta
        ? `<a href="${escapeEmailHtml(cta.url)}" style="display:inline-block;margin-top:24px;background:#8B5CF6;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-size:14px;font-weight:600">${cta.label}</a>`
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
  if (!env.emailConfigured) return { sent: false, status: 'not_configured' };

  try {
    if (env.EMAIL_PROVIDER === 'brevo') {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        redirect: 'error',
        headers: { 'api-key': env.BREVO_API_KEY!, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          sender: { email: env.BREVO_SENDER_EMAIL, name: env.BREVO_SENDER_NAME },
          to: [{ email: opts.to }],
          subject: opts.subject,
          htmlContent: opts.html,
          textContent: opts.text,
        }),
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) {
        logger.warn(`Brevo email delivery request failed (HTTP ${response.status}).`);
        return { sent: false, status: 'failed' };
      }
    } else {
      await getTransporter().sendMail({ from: env.EMAIL_FROM, ...opts });
    }
    return { sent: true, status: 'sent' };
  } catch {
    logger.warn(`Email delivery request failed (${env.EMAIL_PROVIDER}).`);
    return { sent: false, status: 'failed' };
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
      `<strong>${escapeEmailHtml(opts.inviterName)}</strong> shared <strong>${escapeEmailHtml(opts.meetingTitle)}</strong> with you as <strong>${escapeEmailHtml(opts.permission)}</strong>.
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
      `<strong>${escapeEmailHtml(opts.inviterName)}</strong> shared the summary and action items from <strong>${escapeEmailHtml(opts.meetingTitle)}</strong>.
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
      `Hi ${escapeEmailHtml(opts.name)}, your task <strong>${escapeEmailHtml(opts.taskTitle)}</strong> is due <strong>${escapeEmailHtml(opts.deadline)}</strong>.
       ${opts.meetingTitle ? `It came from <strong>${escapeEmailHtml(opts.meetingTitle)}</strong>.` : ''}`,
      { label: 'Review task', url: opts.url },
    ),
  });
}
