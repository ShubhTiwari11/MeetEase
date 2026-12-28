/* eslint-disable react-refresh/only-export-components */
import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Loader2,
  Radio,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { Avatar, Badge, Progress } from '@/components/ui';
import { cn, formatDuration, relativeTime, statusLabel, truncate } from '@/lib/utils';
import type { Meeting, MeetingStatus, SummaryState, Task, TranscriptSource } from '@/lib/types';

/* ------------------------------ Status badge ----------------------------- */

const statusStyles: Record<string, { variant: React.ComponentProps<typeof Badge>['variant']; icon: React.ReactNode }> = {
  scheduled: { variant: 'outline', icon: <Clock3 className="h-3 w-3" /> },
  recording: { variant: 'destructive', icon: <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-destructive" /></span> },
  processing: { variant: 'warning', icon: <Loader2 className="h-3 w-3 animate-spin" /> },
  completed: { variant: 'success', icon: <CheckCircle2 className="h-3 w-3" /> },
  archived: { variant: 'secondary', icon: <Clock3 className="h-3 w-3" /> },
  ready: { variant: 'success', icon: <Sparkles className="h-3 w-3" /> },
  failed: { variant: 'destructive', icon: <AlertTriangle className="h-3 w-3" /> },
  none: { variant: 'outline', icon: <Wand2 className="h-3 w-3" /> },
};

export function StatusBadge({
  status,
  className,
  label,
}: {
  status?: MeetingStatus | SummaryState | string;
  className?: string;
  label?: string;
}) {
  const style = statusStyles[status || ''] || statusStyles.none;
  return (
    <Badge variant={style.variant} className={className}>
      {style.icon}
      {label || statusLabel(status)}
    </Badge>
  );
}

export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={cn('relative flex h-2 w-2', className)}>
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-70" />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-destructive" />
    </span>
  );
}

/* ----------------------------- Provider badge ---------------------------- */

const PROVIDER_LABELS: Record<string, string> = {
  heuristic: 'Heuristic analysis',
  gemini: 'Gemini (free tier)',
  'gemini-rag': 'Gemini RAG',
  retrieval: 'Transcript retrieval',
  'whisper-local': 'Whisper (local)',
  whisper: 'Whisper (local)',
  ollama: 'Ollama (local)',
  'web-speech': 'Browser speech',
  'browser-speech': 'Browser speech',
  mock: 'Mock mode',
  upload: 'Imported transcript',
  none: 'Not analysed',
};

export function ProviderBadge({ provider, className }: { provider?: string | null; className?: string }) {
  if (!provider) return null;
  const heuristic = provider === 'heuristic';
  return (
    <Badge variant={heuristic ? 'warning' : 'accent'} className={className}>
      {heuristic ? <Wand2 className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
      {PROVIDER_LABELS[provider] || provider}
    </Badge>
  );
}

export function providerLabel(provider?: string | null): string {
  if (!provider) return 'Not analysed';
  return PROVIDER_LABELS[provider] || provider;
}

/* ------------------------------ Source badge ----------------------------- */

export function SourceBadge({ source }: { source: TranscriptSource | string }) {
  if (source === 'mic') return <Badge variant="outline">Microphone</Badge>;
  if (source === 'system') return <Badge variant="outline" title="Audio captured from a shared tab or system source">Meeting audio</Badge>;
  if (source === 'browser-speech')
    return (
      <Badge variant="warning" title="Browser speech recognition has no speaker diarization">
        Browser speech
      </Badge>
    );
  if (source === 'upload') return <Badge variant="secondary">Imported</Badge>;
  return <Badge variant="outline">{statusLabel(source)}</Badge>;
}

/* ------------------------------- Stat card ------------------------------- */

export function StatCard({
  label,
  value,
  hint,
  icon,
  accent = 'primary',
  progress,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  accent?: 'primary' | 'accent' | 'success' | 'warning';
  progress?: number;
}) {
  const accentBg = {
    primary: 'bg-primary/10 text-primary',
    accent: 'bg-accent/10 text-accent',
    success: 'bg-success/10 text-success',
    warning: 'bg-warning/10 text-warning',
  }[accent];

  return (
    <div className="surface surface-hover p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
          <p className="mt-1.5 font-display text-2xl font-semibold tracking-tight">{value}</p>
        </div>
        {icon && <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', accentBg)}>{icon}</span>}
      </div>
      {typeof progress === 'number' && <Progress value={progress} className="mt-3" />}
      {hint && <div className="mt-2 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/* ------------------------------ Page header ------------------------------ */

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between', className)}>
      <div className="min-w-0">
        {eyebrow && <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">{eyebrow}</div>}
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ------------------------------ Meeting card ----------------------------- */

export function MeetingCard({ meeting, compact }: { meeting: Meeting; compact?: boolean }) {
  return (
    <Link
      to={`/meetings/${meeting._id}`}
      className="surface surface-hover group flex flex-col gap-3 p-4 shadow-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <StatusBadge status={meeting.status} />
            {meeting.myRole && meeting.myRole !== 'owner' && (
              <Badge variant="secondary">{meeting.myRole === 'editor' ? 'Editor' : 'Viewer'}</Badge>
            )}
          </div>
          <h3 className="line-clamp-2 font-display text-sm font-semibold leading-snug transition-colors group-hover:text-primary">
            {meeting.title}
          </h3>
        </div>
        <span className="shrink-0 rounded-lg border border-border/70 px-2 py-1 text-[11px] tabular-nums text-muted-foreground">
          {formatDuration(meeting.durationMs)}
        </span>
      </div>

      {meeting.summaryPreview ? (
        <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{truncate(meeting.summaryPreview, 150)}</p>
      ) : meeting.description ? (
        <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{truncate(meeting.description, 150)}</p>
      ) : (
        <p className="text-xs leading-5 text-muted-foreground/60">
          {meeting.status === 'recording' ? 'Recording in progress…' : 'No summary yet'}
        </p>
      )}

      {!compact && (
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
          <span>{relativeTime(meeting.startedAt || meeting.createdAt)}</span>
          {meeting.stats?.segmentCount ? <span>{meeting.stats.segmentCount} segments</span> : null}
          {meeting.participantsCount || meeting.participants?.length ? (
            <span>{meeting.participantsCount || meeting.participants.length + 1} people</span>
          ) : null}
          {typeof meeting.pendingTaskCount === 'number' && meeting.pendingTaskCount > 0 && (
            <span className="text-warning">{meeting.pendingTaskCount} open tasks</span>
          )}
          {meeting.summaryProvider && (
            <span className="ml-auto">
              <ProviderBadge provider={meeting.summaryProvider} />
            </span>
          )}
        </div>
      )}
    </Link>
  );
}

/* -------------------------------- Task row ------------------------------- */

const priorityDot: Record<string, string> = {
  urgent: 'bg-primary',
  high: 'bg-primary/70',
  medium: 'bg-primary/45',
  low: 'bg-border',
};

export function TaskRow({
  task,
  onToggle,
  onEdit,
  onDelete,
  compact,
}: {
  task: Task;
  onToggle?: (task: Task) => void;
  onEdit?: (task: Task) => void;
  onDelete?: (task: Task) => void;
  compact?: boolean;
}) {
  const done = task.status === 'done';
  const meeting = task.meetingId && typeof task.meetingId === 'object' ? task.meetingId : null;
  const overdue =
    task.deadline && !done && task.status !== 'cancelled' && new Date(task.deadline).getTime() < Date.now();

  return (
    <div className="group flex items-start gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-muted/40">
      <button
        type="button"
        onClick={() => onToggle?.(task)}
        disabled={!onToggle}
        className={cn(
          'mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border transition-colors',
          done ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:border-primary',
          !onToggle && 'cursor-default',
        )}
        aria-label={done ? 'Mark as not done' : 'Mark as done'}
      >
        {done && <CheckCircle2 className="h-3 w-3" />}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', priorityDot[task.priority])} />
          <button
            type="button"
            onClick={() => onEdit?.(task)}
            className={cn(
              'min-w-0 flex-1 text-left text-[15px] font-medium leading-snug transition-colors',
              onEdit && 'hover:text-primary',
              done && 'text-muted-foreground line-through',
            )}
          >
            {task.title}
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-3.5 text-[13px] text-muted-foreground">
          {task.assigneeName ? (
            <span className="flex items-center gap-1.5">
              <Avatar name={task.assigneeName} size="sm" className="h-5 w-5 text-[9px]" />
              {task.assigneeName}
            </span>
          ) : (
            <span>Unassigned</span>
          )}
          {(task.deadlineText || task.deadline) && (
            <span className={cn(overdue && 'font-medium text-destructive')}>
              {task.deadlineText || `Due ${relativeTime(task.deadline!)}`}
            </span>
          )}
          {meeting && !compact && <span className="truncate">{meeting.title}</span>}
        </div>
      </div>

      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(task)}
          className="mt-0.5 shrink-0 rounded-md p-1.5 text-muted-foreground opacity-100 transition-all hover:bg-destructive/10 hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100"
          aria-label={`Delete ${task.title}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/* ----------------------------- Feature notice ---------------------------- */

export function FeatureNotice({
  title,
  description,
  tone = 'warning',
  action,
  icon,
}: {
  title: string;
  description: React.ReactNode;
  tone?: 'warning' | 'info' | 'success' | 'destructive';
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  const tones = {
    warning: 'border-warning/30 bg-warning/[0.06]',
    info: 'border-accent/30 bg-accent/[0.06]',
    success: 'border-success/30 bg-success/[0.06]',
    destructive: 'border-destructive/30 bg-destructive/[0.06]',
  };
  const iconColor = {
    warning: 'text-warning',
    info: 'text-accent',
    success: 'text-success',
    destructive: 'text-destructive',
  };
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border p-3.5', tones[tone])}>
      <span className={cn('mt-0.5', iconColor[tone])}>
        {icon || <AlertTriangle className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-foreground">{title}</p>
        <div className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</div>
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}

/* ----------------------------- Summary skeleton -------------------------- */

export function SectionTitle({
  icon,
  children,
  count,
  action,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  count?: number;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-display text-sm font-semibold">
        {icon && <span className="text-muted-foreground">{icon}</span>}
        {children}
        {typeof count === 'number' && <span className="text-xs font-normal text-muted-foreground">({count})</span>}
      </h3>
      {action}
    </div>
  );
}

export function CtaLink({
  to,
  children,
  className,
}: {
  to: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link to={to} className={cn('inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline', className)}>
      {children}
      <ArrowRight className="h-3.5 w-3.5" />
    </Link>
  );
}

export function RecordingPill() {
  return (
    <Badge variant="destructive" className="gap-1.5">
      <LiveDot />
      Recording
    </Badge>
  );
}

export function InlineHint({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] leading-5 text-muted-foreground">{children}</p>;
}

export function SourceIcon({ source }: { source?: string }) {
  if (source === 'system') return <Radio className="h-3.5 w-3.5" />;
  return <Radio className="h-3.5 w-3.5" />;
}

export { EmptyState } from '@/components/ui';
