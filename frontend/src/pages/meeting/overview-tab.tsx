import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  AudioLines,
  CalendarClock,
  CheckCircle2,
  Download,
  FileText,
  Folder,
  Headphones,
  HelpCircle,
  ListTodo,
  Loader2,
  Lock,
  MessageSquareQuote,
  Play,
  Sparkles,
  Tag,
  Timer,
  Users,
  Wand2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Progress,
  Skeleton,
} from '@/components/ui';
import { SourceBadge, StatusBadge, TaskRow } from '@/components/common';
import {
  downloadFile,
  formatClock,
  formatDateTime,
  formatDuration,
  titleCase,
  truncate,
} from '@/lib/utils';
import type { MeetingDetailBundle } from '@/lib/types';

type TabKey =
  | 'overview'
  | 'transcript'
  | 'summary'
  | 'tasks'
  | 'chat'
  | 'insights'
  | 'share';

function ParticipantStack({ bundle }: { bundle: MeetingDetailBundle }) {
  const owner = typeof bundle.meeting.ownerId === 'object' ? bundle.meeting.ownerId : null;
  const participants = bundle.meeting.participants || [];
  return (
    <div className="flex items-center">
      <Avatar name={owner?.name || 'Owner'} src={owner?.avatar} size="sm" className="ring-2 ring-card" />
      {participants.slice(0, 4).map((participant, index) => {
        const user = typeof participant.user === 'object' ? participant.user : null;
        return (
          <Avatar
            key={typeof participant.user === 'string' ? participant.user : index}
            name={user?.name || 'Participant'}
            src={user?.avatar}
            size="sm"
            className="-ml-2 ring-2 ring-card"
          />
        );
      })}
      {participants.length > 4 && (
        <span className="-ml-2 flex h-8 w-8 items-center justify-center rounded-full bg-muted text-[10px] font-medium ring-2 ring-card">
          +{participants.length - 4}
        </span>
      )}
    </div>
  );
}

function RecordingPlayer({ meetingId, title }: { meetingId: string; title: string }) {
  const [url, setUrl] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();

  React.useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const { blob } = await api.downloadRecording(meetingId);
      if (url) URL.revokeObjectURL(url);
      setUrl(URL.createObjectURL(blob));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the recording.');
    } finally {
      setLoading(false);
    }
  };

  const download = async () => {
    try {
      const { blob, filename } = await api.downloadRecording(meetingId);
      downloadFile(blob, filename || `${title}-recording.webm`);
    } catch (err) {
      toast.error('Download failed', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-3">
      {url ? (
        <audio controls src={url} className="w-full" preload="metadata">
          Your browser does not support audio playback.
        </audio>
      ) : (
        <div className="flex h-14 items-center justify-center gap-2 rounded-lg border border-dashed border-border text-xs text-muted-foreground">
          <Headphones className="h-4 w-4" />
          {error ? error : 'Recording is available but not loaded yet.'}
        </div>
      )}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={load} loading={loading}>
          {!loading && <Play className="h-3.5 w-3.5" />}
          {url ? 'Reload audio' : 'Load recording'}
        </Button>
        <Button size="sm" variant="ghost" onClick={download}>
          <Download className="h-3.5 w-3.5" /> Download
        </Button>
      </div>
    </div>
  );
}

function SectionCard({
  icon,
  title,
  count,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  count?: number;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <div className="flex items-center gap-2">
          {icon}
          <CardTitle>{title}</CardTitle>
          {typeof count === 'number' && <Badge variant="outline">{count}</Badge>}
        </div>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function OverviewTab({
  bundle,
  onNavigate,
  onRefresh,
}: {
  bundle: MeetingDetailBundle;
  onNavigate: (tab: TabKey) => void;
  onRefresh: () => void;
}) {
  const { meeting, summary, tasks, stats } = bundle;
  const toast = useToast();
  const [regenerating, setRegenerating] = React.useState(false);

  const analytics = useQuery({
    queryKey: ['meeting', meeting._id, 'analytics'],
    queryFn: () => api.meetingAnalytics(meeting._id),
    staleTime: 60_000,
  });

  const preview = useQuery({
    queryKey: ['meeting', meeting._id, 'transcript', 'preview'],
    queryFn: () => api.transcript(meeting._id, { limit: 6 }),
    staleTime: 20_000,
  });

  const pendingTasks = tasks.filter((task) => task.status !== 'done' && task.status !== 'cancelled');
  const owner = typeof meeting.ownerId === 'object' ? meeting.ownerId : null;
  const keyPoints = summary?.discussionPoints?.length ? summary.discussionPoints : null;

  const toggleTask = async (taskId: string, done: boolean) => {
    try {
      await api.updateTask(taskId, { status: done ? 'done' : 'todo' });
      onRefresh();
    } catch (err) {
      toast.error('Could not update task', err instanceof Error ? err.message : undefined);
    }
  };

  const generate = async () => {
    setRegenerating(true);
    try {
      await api.generateSummary(meeting._id, true);
      toast.success('Summary queued', 'This page updates automatically when analysis finishes.');
      onRefresh();
    } catch (err) {
      toast.error('Could not generate summary', err instanceof Error ? err.message : undefined);
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <div className="space-y-4">
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" /> Summary
              </CardTitle>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <StatusBadge status={meeting.ai?.summaryStatus || 'none'} />
                {summary && (
                  <span className="text-[11px] text-muted-foreground">
                    {summary.sourceSegmentCount} transcript segment
                    {summary.sourceSegmentCount === 1 ? '' : 's'} analysed
                  </span>
                )}
              </div>
            </div>
            {summary && (
              <Button size="sm" variant="ghost" className="shrink-0" onClick={() => onNavigate('summary')}>
                Full summary <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {meeting.ai?.summaryStatus === 'processing' ? (
              <div className="flex items-center gap-3 rounded-xl border border-warning/25 bg-warning/[0.06] p-3 text-xs text-warning">
                <Loader2 className="h-4 w-4 animate-spin" />
                Summary generation is running. You can keep working; this card refreshes automatically.
              </div>
            ) : summary?.executiveSummary ? (
              <div className="space-y-4">
                <p className="text-sm leading-6 text-foreground/85">{summary.executiveSummary}</p>
                {summary.topics.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {summary.topics.slice(0, 10).map((topic) => (
                      <Badge key={topic} variant="secondary">
                        {topic}
                      </Badge>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => onNavigate('summary')}>
                    <FileText className="h-3.5 w-3.5" /> Open summary
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onNavigate('chat')}>
                    <Sparkles className="h-3.5 w-3.5" /> Ask about this meeting
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs leading-5 text-muted-foreground">
                  {meeting.stats.segmentCount > 0
                    ? 'Transcript exists but no summary has been generated yet.'
                    : 'There is no transcript to analyse yet. Record the meeting or import a transcript first.'}
                </p>
                <Button
                  size="sm"
                  onClick={generate}
                  loading={regenerating}
                  disabled={meeting.stats.segmentCount === 0 || !bundle.capabilities.canEdit}
                >
                  {!regenerating && <Wand2 className="h-3.5 w-3.5" />}
                  Generate summary
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <SectionCard
          icon={<MessageSquareQuote className="h-4 w-4 text-accent" />}
          title="Key Discussion Points"
          count={keyPoints?.length ?? summary?.keyTakeaways.length}
        >
          {keyPoints ? (
            <ol className="space-y-3">
              {keyPoints.map((point, index) => (
                <li key={index} className="flex gap-3">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/10 text-[10px] font-semibold text-accent">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">{point.topic}</p>
                    <p className="mt-0.5 text-xs leading-6 text-muted-foreground">{point.details}</p>
                    {typeof point.timestamp === 'number' && (
                      <span className="mt-1 inline-block font-mono text-[10px] text-muted-foreground/70">
                        {formatClock(point.timestamp)}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          ) : summary?.keyTakeaways.length ? (
            <ul className="space-y-2.5">
              {summary.keyTakeaways.map((takeaway, index) => (
                <li key={index} className="flex gap-3 text-xs leading-6">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    {index + 1}
                  </span>
                  <span className="text-foreground/90">{takeaway}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              Key discussion points appear after the meeting is analysed.
            </p>
          )}
        </SectionCard>

        <SectionCard
          icon={<CheckCircle2 className="h-4 w-4 text-success" />}
          title="Decisions Made"
          count={summary?.decisions.length}
        >
          {summary?.decisions.length ? (
            <ul className="space-y-2">
              {summary.decisions.map((decision, index) => (
                <li key={index} className="flex gap-2 text-xs leading-6">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                  <span>
                    {decision.text}
                    {typeof decision.timestamp === 'number' && (
                      <span className="ml-1 font-mono text-[10px] text-muted-foreground/70">
                        {formatClock(decision.timestamp)}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No confirmed decisions were recorded in this meeting.</p>
          )}
        </SectionCard>

        <SectionCard
          icon={<ListTodo className="h-4 w-4 text-accent" />}
          title="Action Items"
          count={tasks.length}
          action={
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Manage <ArrowRight className="h-3.5 w-3.5" />
            </button>
          }
        >
          {tasks.length ? (
            <div className="space-y-0.5">
              <p className="mb-2 text-[11px] text-muted-foreground">
                {pendingTasks.length} open · {tasks.length - pendingTasks.length} completed or cancelled
              </p>
              {tasks.map((task) => (
                <TaskRow
                  key={task._id}
                  task={task}
                  compact
                  onToggle={(item) => toggleTask(item._id, item.status !== 'done')}
                  onEdit={() => onNavigate('tasks')}
                />
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <p className="text-xs text-muted-foreground">No action items were extracted from this meeting.</p>
              {meeting.stats.segmentCount > 0 && bundle.capabilities.canEdit && (
                <Button size="sm" variant="outline" onClick={() => onNavigate('tasks')}>
                  Extract from transcript
                </Button>
              )}
            </div>
          )}
        </SectionCard>

        <SectionCard
          icon={<HelpCircle className="h-4 w-4 text-warning" />}
          title="Open Questions"
          count={summary?.unresolvedQuestions.length}
        >
          {summary?.unresolvedQuestions.length ? (
            <ul className="space-y-2">
              {summary.unresolvedQuestions.map((question, index) => (
                <li key={index} className="flex gap-2 text-xs leading-6">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
                  <span>{question}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              No open questions — everything raised in this meeting was answered or resolved.
            </p>
          )}
        </SectionCard>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-2">
              <AudioLines className="h-4 w-4 text-primary" />
              <CardTitle>Transcript preview</CardTitle>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('transcript')}
              className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Open transcript <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </CardHeader>
          <CardContent>
            {preview.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ) : preview.data?.segments.length ? (
              <div className="space-y-2.5">
                {preview.data.segments.slice(-4).map((segment) => (
                  <div key={segment._id} className="flex gap-2">
                    <span
                      className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: segment.speakerColor }}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold" style={{ color: segment.speakerColor }}>
                          {segment.speakerName}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {formatClock(segment.startTime)}
                        </span>
                        <SourceBadge source={segment.source} />
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">{truncate(segment.text, 220)}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-4 text-center text-xs text-muted-foreground">No transcript segments saved yet.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        {(meeting.recording?.storageKey || meeting.recording?.error) && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Headphones className="h-4 w-4 text-accent" /> Recording
              </CardTitle>
              <p className="text-[11px] text-muted-foreground">
                {meeting.recording.storageKey
                  ? `${meeting.recording.channels?.join(', ') || 'audio'} · ${
                    meeting.recording.sizeBytes ? `${(meeting.recording.sizeBytes / 1024 / 1024).toFixed(1)} MB` : 'stored'
                  }`
                  : 'Audio file unavailable'}
              </p>
            </CardHeader>
            <CardContent>
              {meeting.recording.storageKey
                ? <RecordingPlayer meetingId={meeting._id} title={meeting.title} />
                : <p className="text-xs text-muted-foreground">{meeting.recording.error}</p>}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Meeting details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <CalendarClock className="h-3.5 w-3.5" /> Started
              </span>
              <span>{formatDateTime(meeting.startedAt || meeting.createdAt)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Timer className="h-3.5 w-3.5" /> Duration
              </span>
              <span>{formatDuration(meeting.durationMs)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Users className="h-3.5 w-3.5" /> Host
              </span>
              <span className="truncate">{owner?.name || 'You'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Folder className="h-3.5 w-3.5" /> Folder
              </span>
              <span>{typeof meeting.folderId === 'object' && meeting.folderId ? meeting.folderId.name : 'None'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Lock className="h-3.5 w-3.5" /> Access
              </span>
              <span>{bundle.role === 'owner' ? 'Owner' : bundle.role === 'editor' ? 'Editor' : 'Viewer'}</span>
            </div>
            {meeting.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2.5">
                {meeting.tags.map((tag) => (
                  <Badge key={tag} variant="secondary">
                    <Tag className="h-2.5 w-2.5" /> {tag}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>Participants</CardTitle>
            <Badge variant="outline">
              {bundle.meeting.participantsCount || bundle.meeting.participants.length + 1}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <ParticipantStack bundle={bundle} />
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Avatar name={owner?.name || 'Owner'} src={owner?.avatar} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{owner?.name || 'Owner'}</p>
                  <p className="truncate text-[10px] text-muted-foreground">{owner?.email}</p>
                </div>
                <Badge variant="default">Owner</Badge>
              </div>
              {meeting.participants.map((participant, index) => {
                const participantUser = typeof participant.user === 'object' ? participant.user : null;
                return (
                  <div key={participantUser?._id || index} className="flex items-center gap-2">
                    <Avatar name={participantUser?.name || 'Participant'} src={participantUser?.avatar} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{participantUser?.name || 'Participant'}</p>
                      <p className="truncate text-[10px] text-muted-foreground">{participantUser?.email}</p>
                    </div>
                    <Badge variant="secondary">{titleCase(participant.role)}</Badge>
                  </div>
                );
              })}
            </div>
            {bundle.capabilities.canShare && (
              <Button size="sm" variant="outline" className="w-full" onClick={() => onNavigate('share')}>
                <Users className="h-3.5 w-3.5" /> Manage access
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Participation</CardTitle>
              <p className="mt-1 text-[11px] text-muted-foreground">{stats.note}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('transcript')}
              className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Transcript <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </CardHeader>
          <CardContent>
            {stats.speakers.length ? (
              <div className="space-y-3">
                {stats.speakers.map((speaker) => (
                  <div key={speaker.speakerId}>
                    <div className="mb-1.5 flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: speaker.color }} />
                        <span className="font-medium">{speaker.displayName}</span>
                        {speaker.isUnknown && (
                          <Badge variant="outline" className="px-1 py-0 text-[9px]">
                            unidentified
                          </Badge>
                        )}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {speaker.share}% · {formatDuration(speaker.speakingMs)}
                      </span>
                    </div>
                    <Progress value={speaker.share} indicatorClassName="bg-[var(--speaker)]" />
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-4 text-center text-xs text-muted-foreground">
                Participation appears after transcript segments are saved.
              </p>
            )}
            {analytics.data && (
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border/60 pt-3">
                <div className="text-center">
                  <p className="font-display text-base font-semibold">{analytics.data.totals.words}</p>
                  <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Words</p>
                </div>
                <div className="text-center">
                  <p className="font-display text-base font-semibold">{analytics.data.totals.speakers}</p>
                  <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Speakers</p>
                </div>
                <div className="text-center">
                  <p className="font-display text-base font-semibold">
                    {analytics.data.totals.transcriptionCoverage !== null
                      ? `${analytics.data.totals.transcriptionCoverage}%`
                      : '—'}
                  </p>
                  <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Coverage</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
