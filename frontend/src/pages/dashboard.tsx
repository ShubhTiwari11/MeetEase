import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Loader2, Mic, Plus, Square } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { cn, formatClock, relativeTime } from '@/lib/utils';
import { useAuthStore } from '@/store/auth';
import { Button, EmptyState, Skeleton } from '@/components/ui';
import type { Meeting, Task, TaskPriority } from '@/lib/types';

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

const PRIORITY_DOT: Record<TaskPriority, string> = {
  urgent: 'bg-primary',
  high: 'bg-primary/70',
  medium: 'bg-primary/45',
  low: 'bg-border',
};

function LiveTimer({ startedAt }: { startedAt?: string }) {
  const [elapsed, setElapsed] = React.useState(() =>
    startedAt ? Math.max(0, Date.now() - new Date(startedAt).getTime()) : 0,
  );
  React.useEffect(() => {
    if (!startedAt) return;
    const id = window.setInterval(
      () => setElapsed(Math.max(0, Date.now() - new Date(startedAt).getTime())),
      1000,
    );
    return () => window.clearInterval(id);
  }, [startedAt]);
  return <span className="font-mono text-sm tabular-nums">{formatClock(elapsed)}</span>;
}

function HomeSkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-12">
      <div className="space-y-2">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="mx-auto h-20 w-64 rounded-full" />
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-16 w-full rounded-xl" />
        ))}
      </div>
    </div>
  );
}

function MeetingRow({ meeting }: { meeting: Meeting }) {
  const processing = meeting.ai?.summaryStatus === 'processing' || meeting.status === 'processing';
  return (
    <Link
      to={`/meetings/${meeting._id}`}
      className="group flex items-center justify-between gap-4 rounded-xl px-4 py-3.5 transition-colors hover:bg-muted/40"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{meeting.title}</p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {meeting.summaryPreview || 'No summary yet'}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-[11px] text-muted-foreground">
        <span>{relativeTime(meeting.startedAt || meeting.updatedAt)}</span>
        {processing ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-label="Processing" />
        ) : (
          <ArrowRight className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
        )}
      </div>
    </Link>
  );
}

export function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.dashboard(),
    refetchInterval: 60_000,
  });

  const toggleTask = useMutation({
    mutationFn: (task: Task) =>
      api.updateTask(task._id, { status: task.status === 'done' ? 'todo' : 'done' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) =>
      toast.error('Could not update task', err instanceof Error ? err.message : 'Try again.'),
  });

  const stopRecording = useMutation({
    mutationFn: (meeting: Meeting) =>
      api.stopMeeting(meeting._id, {
        durationMs: meeting.startedAt ? Date.now() - new Date(meeting.startedAt).getTime() : 0,
        channels: ['mic'],
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['meetings'] });
      toast.success('Recording stopped', 'Summary and action items are processing.');
      navigate('/library');
    },
    onError: (err) =>
      toast.error('Could not stop recording', err instanceof Error ? err.message : 'Try again.'),
  });

  if (isLoading) return <HomeSkeleton />;

  if (isError || !data) {
    return (
      <EmptyState
        icon={<Mic className="h-5 w-5" />}
        title="Could not load your home"
        description={error instanceof Error ? error.message : 'The API did not respond.'}
        action={
          <Button onClick={() => refetch()} loading={isFetching}>
            Try again
          </Button>
        }
      />
    );
  }

  const live = data.recentMeetings.find((meeting) => meeting.status === 'recording');
  const recentMeetings = data.recentMeetings.filter((meeting) => meeting.status !== 'recording').slice(0, 5);
  const openTasks = data.upcomingDeadlines.filter((task) => task.status !== 'done').slice(0, 5);

  return (
    <div className="mx-auto max-w-3xl space-y-14">
      <header className="pt-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {greeting()}, {user?.name?.split(' ')[0] || 'there'}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {data.stats.pendingTasks > 0
            ? `${data.stats.pendingTasks} open task${data.stats.pendingTasks === 1 ? '' : 's'} need your attention.`
            : 'Everything is clear for now.'}
        </p>
      </header>

      <section className="flex flex-col items-center py-4">
        {live ? (
          <div className="flex w-full max-w-md flex-col items-center gap-5 rounded-2xl border border-destructive/25 bg-destructive/[0.04] px-8 py-7">
            <div className="flex items-center gap-3">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-destructive" />
              </span>
              <span className="text-xs font-medium text-destructive">Recording</span>
              <LiveTimer startedAt={live.startedAt} />
            </div>
            <p className="max-w-xs truncate text-center text-sm text-muted-foreground">{live.title}</p>
            <Button
              variant="destructive"
              size="lg"
              onClick={() => stopRecording.mutate(live)}
              loading={stopRecording.isPending}
              className="rounded-full px-8"
            >
              {!stopRecording.isPending && <Square className="h-4 w-4 fill-current" />}
              Stop recording
            </Button>
          </div>
        ) : (
          <Button
            asChild
            size="lg"
            className="h-20 rounded-full px-12 text-base shadow-[0_18px_40px_-18px_hsl(var(--primary))]"
          >
            <Link to="/record">
              <Mic className="h-6 w-6" /> Start recording
            </Link>
          </Button>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between px-1">
          <h2 className="text-sm font-medium">Recent meetings</h2>
          <Link to="/library" className="text-xs text-muted-foreground hover:text-foreground">
            See all
          </Link>
        </div>
        {recentMeetings.length ? (
          <div className="divide-y divide-border/40">
            {recentMeetings.map((meeting) => (
              <MeetingRow key={meeting._id} meeting={meeting} />
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-between rounded-xl bg-muted/30 px-4 py-5">
            <p className="text-sm text-muted-foreground">No meetings yet.</p>
            <Button asChild size="sm" variant="ghost">
              <Link to="/record">
                <Plus className="h-3.5 w-3.5" /> Record one
              </Link>
            </Button>
          </div>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between px-1">
          <h2 className="text-sm font-medium">Open tasks</h2>
          <Link to="/tasks" className="text-xs text-muted-foreground hover:text-foreground">
            See all
          </Link>
        </div>
        {openTasks.length ? (
          <div className="space-y-0.5">
            {openTasks.map((task) => (
              <div
                key={task._id}
                className="group flex items-center gap-3 rounded-xl px-4 py-3 transition-colors hover:bg-muted/40"
              >
                <button
                  type="button"
                  onClick={() => toggleTask.mutate(task)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-border transition-colors hover:border-primary"
                  aria-label={`Mark “${task.title}” as done`}
                >
                  <Check className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-40" />
                </button>
                <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', PRIORITY_DOT[task.priority])} />
                <span className="min-w-0 flex-1 truncate text-sm">{task.title}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {task.deadline ? relativeTime(task.deadline) : 'No due date'}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl bg-muted/30 px-4 py-5 text-sm text-muted-foreground">
            No open tasks. You're all caught up.
          </div>
        )}
      </section>
    </div>
  );
}
