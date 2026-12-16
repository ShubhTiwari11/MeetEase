import * as React from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Copy, Link2, Mail, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
} from '@/components/ui';
import { FeatureNotice } from '@/components/common';
import { copyToClipboard, formatDateTime } from '@/lib/utils';
import type { EmailStatus, MeetingDetailBundle } from '@/lib/types';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ShareResult {
  shareUrl: string;
  emailSent: boolean;
  emailStatus: EmailStatus;
  expiresAt: string;
  invitation: { id: string };
}

const emailProblem = (status: EmailStatus) => status === 'not_configured'
  ? 'Email delivery is not configured'
  : 'Email delivery failed';

export function ShareTab({ bundle }: { bundle: MeetingDetailBundle }) {
  const { meeting, capabilities, role, summary } = bundle;
  const toast = useToast();

  const [email, setEmail] = React.useState('');
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [emailResult, setEmailResult] = React.useState<ShareResult | null>(null);
  const [linkError, setLinkError] = React.useState<string | null>(null);
  const [linkResult, setLinkResult] = React.useState<ShareResult | null>(null);

  const emailShare = useMutation({
    mutationFn: (recipient: string) => api.shareSummary(meeting._id, { email: recipient }),
    onSuccess: (result) => {
      setEmailResult(result);
      setEmailError(null);
      setEmail('');
      if (result.emailSent) {
        toast.success('Summary emailed', 'The recipient can open it without signing in.');
      } else {
        toast.info('Summary link created', `${emailProblem(result.emailStatus)}. You can copy the link and send it yourself.`);
      }
    },
    onError: (error) => {
      setEmailError(error instanceof Error ? error.message : 'Could not share the summary by email.');
    },
  });

  const linkShare = useMutation({
    mutationFn: () => api.shareSummary(meeting._id, {}),
    onSuccess: (result) => {
      setLinkResult(result);
      setLinkError(null);
      toast.success('Shareable link created', 'Anyone with the link can read the summary and action items.');
    },
    onError: (error) => {
      setLinkError(error instanceof Error ? error.message : 'Could not create a shareable link.');
    },
  });

  const revoke = useMutation({
    mutationFn: (invitationId: string) => api.revokeInvitation(meeting._id, invitationId),
    onSuccess: (_result, invitationId) => {
      if (linkResult?.invitation.id === invitationId) setLinkResult(null);
      if (emailResult?.invitation.id === invitationId) setEmailResult(null);
      toast.success('Share link revoked');
    },
    onError: (error) => toast.error('Could not revoke link', error instanceof Error ? error.message : undefined),
  });

  const copyLink = (value: string) =>
    void copyToClipboard(value)
      .then(() => toast.success('Link copied'))
      .catch(() => toast.error('Could not copy the link'));

  if (!capabilities.canShare) {
    return (
      <FeatureNotice
        tone="info"
        title={`You have ${role} access`}
        description="Only the meeting owner can share this meeting's summary."
      />
    );
  }

  const submitEmail = (event: React.FormEvent) => {
    event.preventDefault();
    const recipient = email.trim();
    if (!EMAIL_PATTERN.test(recipient)) {
      setEmailError('Enter a valid email address.');
      return;
    }
    setEmailError(null);
    emailShare.mutate(recipient);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" /> Share via email
          </CardTitle>
          <p className="text-xs leading-5 text-muted-foreground">
            Send a secure, read-only link to the meeting summary and action items. The recipient does not need a
            MeetEase account.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={submitEmail}>
            <div className="flex-1">
              <Field label="Recipient email" htmlFor="share-email">
                <Input
                  id="share-email"
                  type="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (emailError) setEmailError(null);
                  }}
                  placeholder="teammate@company.com"
                  autoComplete="email"
                  disabled={!summary}
                />
              </Field>
            </div>
            <Button type="submit" loading={emailShare.isPending} disabled={!summary || !email.trim()}>
              <Mail className="h-4 w-4" /> Send summary
            </Button>
          </form>

          {!summary && (
            <p className="text-[11px] text-muted-foreground">
              Generate a summary for this meeting before sharing it.
            </p>
          )}

          {emailError && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
              {emailError}
            </p>
          )}

          {emailResult && (
            <div className="space-y-2 rounded-lg border border-success/30 bg-success/[0.06] p-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-success">
                <Check className="h-3.5 w-3.5" />
                {emailResult.emailSent ? 'Summary email submitted' : `Link created — ${emailProblem(emailResult.emailStatus)}`}
              </p>
              <p className="text-[11px] leading-5 text-muted-foreground">
                {emailResult.emailSent
                  ? 'The recipient can open the summary without signing in.'
                  : 'Copy the link below and send it to your recipient from your own email client.'}
              </p>
              <div className="flex gap-1.5">
                <Input readOnly value={emailResult.shareUrl} className="h-8 text-[11px]" />
                <Button size="sm" variant="outline" onClick={() => copyLink(emailResult.shareUrl)}>
                  <Copy className="h-3.5 w-3.5" /> Copy
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  Expires {formatDateTime(emailResult.expiresAt)}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  loading={revoke.isPending && revoke.variables === emailResult.invitation.id}
                  onClick={() => revoke.mutate(emailResult.invitation.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Revoke link
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-accent" /> Create a shareable link
          </CardTitle>
          <p className="text-xs leading-5 text-muted-foreground">
            Generate an expiring link that anyone can open without signing in. It shows only the summary and action
            items — never the transcript, recording or participant details.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {linkError && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
              {linkError}
            </p>
          )}

          {linkResult ? (
            <div className="space-y-2.5 rounded-lg border border-success/30 bg-success/[0.06] p-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-success">
                <Check className="h-3.5 w-3.5" /> Shareable link created
              </p>
              <div className="flex gap-1.5">
                <Input readOnly value={linkResult.shareUrl} className="h-9 text-[11px]" />
                <Button size="sm" variant="outline" onClick={() => copyLink(linkResult.shareUrl)}>
                  <Copy className="h-3.5 w-3.5" /> Copy
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  Expires {formatDateTime(linkResult.expiresAt)}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  loading={revoke.isPending && revoke.variables === linkResult.invitation.id}
                  onClick={() => revoke.mutate(linkResult.invitation.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Revoke link
                </Button>
              </div>
            </div>
          ) : (
            <Button
              className="w-full sm:w-auto"
              variant="outline"
              onClick={() => linkShare.mutate()}
              loading={linkShare.isPending}
              disabled={!summary}
            >
              <Link2 className="h-4 w-4" /> {summary ? 'Create shareable link' : 'Generate a summary first'}
            </Button>
          )}

          <div className="flex items-start gap-1.5 text-[11px] leading-5 text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            <span>
              Links expire automatically and can be revoked at any time. Only the summary and action items are shared.
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
