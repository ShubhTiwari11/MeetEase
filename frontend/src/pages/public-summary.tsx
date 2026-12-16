import * as React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, HelpCircle, ListChecks, ShieldCheck, Sparkles, Target } from 'lucide-react';
import { api } from '@/lib/api';
import { Logo } from '@/components/brand/logo';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@/components/ui';
import { formatDate, formatDuration } from '@/lib/utils';
import type { TaskPriority } from '@/lib/types';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-dvh overflow-hidden bg-background">
      <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
      <div className="relative mx-auto w-full max-w-3xl px-5 py-8 sm:px-8">
        <div className="flex items-center justify-between">
          <Logo />
          <Badge variant="outline" className="gap-1">
            <ShieldCheck className="h-3 w-3" /> Shared summary
          </Badge>
        </div>
        <div className="py-8">{children}</div>
        <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
          <ShieldCheck className="h-3 w-3" /> This link shows the summary and action items only. It never exposes the
          transcript, recording or participant details.
        </p>
      </div>
    </div>
  );
}

function ErrorCard({ message }: { message: string }) {
  return (
    <Card className="mx-auto w-full max-w-md">
      <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-warning/10 text-warning">
          <AlertTriangle className="h-5 w-5" />
        </span>
        <div>
          <p className="font-display text-lg font-semibold">This summary link cannot be used</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{message}</p>
        </div>
      </CardContent>
    </Card>
  );
}

const priorityLabel: Record<TaskPriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export function PublicSummaryPage() {
  const { token } = useParams<{ token: string }>();
  const query = useQuery({
    queryKey: ['public-summary', token],
    queryFn: () => api.publicSummary(token!),
    enabled: Boolean(token),
    retry: false,
  });

  if (query.isLoading) {
    return (
      <Shell>
        <Card>
          <CardContent className="space-y-3 py-8">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      </Shell>
    );
  }

  if (query.isError || !query.data) {
    return (
      <Shell>
        <ErrorCard
          message={
            query.error instanceof Error
              ? query.error.message
              : 'The link may have expired or been revoked by the host.'
          }
        />
      </Shell>
    );
  }

  const { meeting, summary, tasks, expiresAt } = query.data;

  return (
    <Shell>
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="outline">Meeting summary</Badge>
              <span className="text-[11px] text-muted-foreground">Link expires {formatDate(expiresAt, { dateStyle: 'medium' })}</span>
            </div>
            <CardTitle className="mt-2 font-display text-2xl leading-tight sm:text-3xl">{meeting.title}</CardTitle>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              {meeting.startedAt && <span>{formatDate(meeting.startedAt, { dateStyle: 'long' })}</span>}
              {typeof meeting.durationMs === 'number' && meeting.durationMs > 0 && (
                <span>· {formatDuration(meeting.durationMs)}</span>
              )}
            </div>
            {meeting.description && (
              <p className="mt-2 text-xs leading-6 text-muted-foreground">{meeting.description}</p>
            )}
          </CardHeader>
        </Card>

        {!summary ? (
          <Card>
            <CardContent className="py-10 text-center">
              <p className="font-display text-sm font-semibold">The summary is not ready yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                The host is still preparing this meeting. Check back later or ask them to resend the link.
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" /> Summary
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-[15px] leading-7 text-foreground/90">{summary.executiveSummary}</p>
                {summary.topics.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
                    {summary.topics.map((topic) => (
                      <Badge key={topic} variant="secondary">
                        {topic}
                      </Badge>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-4 w-4 text-primary" /> Key Discussion Points
                </CardTitle>
              </CardHeader>
              <CardContent>
                {summary.discussionPoints.length ? (
                  <ol className="space-y-3">
                    {summary.discussionPoints.map((point, index) => (
                      <li key={index} className="flex gap-3">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/10 text-[10px] font-semibold text-accent">
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">{point.topic}</p>
                          <p className="mt-0.5 text-xs leading-6 text-muted-foreground">{point.details}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-muted-foreground">No distinct discussion points were shared.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ListChecks className="h-4 w-4 text-primary" /> Action Items
                </CardTitle>
              </CardHeader>
              <CardContent>
                {tasks.length ? (
                  <ul className="divide-y divide-border/60">
                    {tasks.map((task, index) => {
                      const done = task.status === 'done';
                      return (
                        <li key={index} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                          <span
                            className={
                              done
                                ? 'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-border'
                                : 'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60'
                            }
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <p
                                className={
                                  done
                                    ? 'text-[15px] font-semibold leading-snug text-muted-foreground line-through'
                                    : 'text-[15px] font-semibold leading-snug'
                                }
                              >
                                {task.title}
                              </p>
                              <Badge variant={task.priority === 'urgent' || task.priority === 'high' ? 'warning' : 'outline'}>
                                {priorityLabel[task.priority]}
                              </Badge>
                            </div>
                            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                              <span>{task.assigneeName || 'Unassigned'}</span>
                              {(task.deadlineText || task.deadline) && (
                                <span>Due {task.deadlineText || formatDate(task.deadline, { dateStyle: 'medium' })}</span>
                              )}
                              {done && <span className="text-success">Completed</span>}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">No action items were shared for this meeting.</p>
                )}
              </CardContent>
            </Card>

            <div className="grid gap-4 sm:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-muted-foreground" /> Decisions
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {summary.decisions.length ? (
                    <ul className="space-y-2">
                      {summary.decisions.map((decision, index) => (
                        <li key={index} className="flex gap-2 text-xs leading-5 text-muted-foreground">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" />
                          <span>{decision.text}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">No explicit decisions were recorded.</p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <HelpCircle className="h-4 w-4 text-muted-foreground" /> Open Questions
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {summary.unresolvedQuestions.length ? (
                    <ul className="space-y-2">
                      {summary.unresolvedQuestions.map((question, index) => (
                        <li key={index} className="flex gap-2 text-xs leading-5 text-muted-foreground">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" />
                          <span>{question}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">No unresolved questions were shared.</p>
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}
