import * as React from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  AudioLines,
  BarChart3,
  CheckSquare,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Mic,
  MoreHorizontal,
  Pencil,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { useMeetingRoom } from '@/hooks/useMeetingSocket';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  Input,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Textarea,
} from '@/components/ui';
import { EmptyState, FeatureNotice, LiveDot } from '@/components/common';
import { downloadFile, copyToClipboard, formatDate, formatDuration } from '@/lib/utils';
import type { MeetingDetailBundle } from '@/lib/types';
import { OverviewTab } from './overview-tab';
import { TranscriptTab } from './transcript-tab';
import { SummaryTab } from './summary-tab';
import { TasksTab } from './tasks-tab';
import { ChatTab } from './chat-tab';
import { InsightsTab } from './insights-tab';
import { ShareTab } from './share-tab';

const TABS = [
  { value: 'summary', label: 'Summary', icon: Wand2 },
  { value: 'transcript', label: 'Transcript', icon: AudioLines },
  { value: 'tasks', label: 'Tasks', icon: CheckSquare },
  { value: 'overview', label: 'Overview', icon: Sparkles },
  { value: 'chat', label: 'Ask AI', icon: MessageIcon },
  { value: 'insights', label: 'Insights', icon: BarChart3 },
  { value: 'share', label: 'Share', icon: Share2 },
] as const;

function MessageIcon(props: React.ComponentProps<typeof Sparkles>) {
  return <Sparkles {...props} />;
}

function MeetingSkeleton() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-5 w-40" />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-80 max-w-full" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-10 w-48" />
      </div>
      <Skeleton className="h-10 w-full max-w-2xl" />
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Skeleton className="h-96 rounded-2xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    </div>
  );
}

export function MeetingDetailPage() {
  const { meetingId } = useParams<{ meetingId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = React.useState(() => searchParams.get('tab') || 'summary');
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [deleteOpen, setDeleteOpen] = React.useState(false);

  const bundleQuery = useQuery({
    queryKey: ['meeting', meetingId],
    queryFn: () => api.getMeeting(meetingId!),
    enabled: Boolean(meetingId),
    refetchInterval: (query) => {
      const data = query.state.data as MeetingDetailBundle | undefined;
      return data?.meeting.status === 'recording' || data?.meeting.ai?.summaryStatus === 'processing'
        ? 8_000
        : false;
    },
  });

  const bundle = bundleQuery.data;

  useMeetingRoom(meetingId, {
    onSummary: () => {
      void queryClient.invalidateQueries({ queryKey: ['meeting', meetingId] });
      void queryClient.invalidateQueries({ queryKey: ['meeting', meetingId, 'summary'] });
    },
    onTask: () => {
      void queryClient.invalidateQueries({ queryKey: ['meeting', meetingId] });
    },
  });

  const refresh = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['meeting', meetingId] });
    void queryClient.invalidateQueries({ queryKey: ['meetings'] });
  }, [queryClient, meetingId]);

  const updateMeeting = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.updateMeeting(meetingId!, body),
    onSuccess: () => {
      refresh();
      toast.success('Meeting updated');
    },
    onError: (error) => toast.error('Could not update meeting', error instanceof Error ? error.message : undefined),
  });

  const deleteMeeting = useMutation({
    mutationFn: () => api.deleteMeeting(meetingId!),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['meetings'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      navigate('/library');
      toast.toast({
        kind: 'success',
        title: 'Deleted',
        duration: 6000,
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await api.restoreMeeting(meetingId!);
              void queryClient.invalidateQueries({ queryKey: ['meetings'] });
              void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            } catch {
              toast.error('Could not undo', 'The meeting could not be restored.');
            }
          },
        },
      });
    },
    onError: (error) => toast.error('Could not delete meeting', error instanceof Error ? error.message : undefined),
  });

  const deleteSummary = useMutation({
    mutationFn: () => api.deleteSummary(meetingId!),
    onSuccess: () => {
      refresh();
      toast.toast({
        kind: 'success',
        title: 'Summary deleted',
        duration: 6000,
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await api.restoreSummary(meetingId!);
              refresh();
            } catch {
              toast.error('Could not undo', 'The summary could not be restored.');
            }
          },
        },
      });
    },
    onError: (error) =>
      toast.error('Could not delete summary', error instanceof Error ? error.message : undefined),
  });

  const suggestTitle = useMutation({
    mutationFn: () => api.generateTitle(meetingId!),
    onSuccess: (generated) => {
      setTitle(generated);
      setRenameOpen(true);
      toast.success('Title suggested', 'Review it before saving.');
    },
    onError: (error) => toast.error('Could not generate a title', error instanceof Error ? error.message : undefined),
  });

  React.useEffect(() => {
    const meeting = bundle?.meeting;
    if (!meeting) return;
    setTitle(meeting.title);
    setDescription(meeting.description || '');
  }, [bundle]);

  const changeTab = (next: string) => {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'summary') params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  if (bundleQuery.isLoading) return <MeetingSkeleton />;

  if (bundleQuery.isError || !bundle) {
    const message = bundleQuery.error instanceof Error ? bundleQuery.error.message : 'The meeting could not be loaded.';
    const forbidden = message.toLowerCase().includes('access') || message.toLowerCase().includes('permission');
    return (
      <EmptyState
        icon={<Users className="h-5 w-5" />}
        title={forbidden ? 'You do not have access to this meeting' : 'Meeting not found'}
        description={
          forbidden
            ? 'Meeting transcripts are private by default. Ask the owner to invite you with a viewer or editor role.'
            : message
        }
        action={
          <Button variant="outline" asChild>
            <Link to="/library">
              <ArrowLeft className="h-4 w-4" /> Back to library
            </Link>
          </Button>
        }
      />
    );
  }

  const { meeting, capabilities, summary } = bundle;
  const isLive = meeting.status === 'recording';
  const busy =
    isLive || meeting.status === 'processing' || meeting.ai?.summaryStatus === 'processing';

  const exportSummary = async (format: 'md' | 'pdf' | 'docx' | 'txt') => {
    try {
      const { blob, filename } = await api.exportSummary(meeting._id, format);
      downloadFile(blob, filename || `${meeting.title}-summary.${format}`);
    } catch (error) {
      toast.error('Export failed', error instanceof Error ? error.message : undefined);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Link to="/library" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowLeft className="h-3 w-3" /> Library
        </Link>
        <ChevronRight className="h-3 w-3 text-muted-foreground/40" />
        <span className="truncate">{meeting.title}</span>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight">{meeting.title}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>
              {formatDate(meeting.startedAt || meeting.createdAt, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>
            <span className="text-muted-foreground/40">·</span>
            <span>{formatDuration(meeting.durationMs)}</span>
          </div>
          {meeting.description && (
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{meeting.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isLive && capabilities.canRecord && (
            <Button asChild variant="destructive">
              <Link to={`/record?meeting=${meeting._id}`}>
                <LiveDot /> Join live recording
              </Link>
            </Button>
          )}
          {capabilities.canShare && (
            <Button variant="outline" onClick={() => changeTab('share')}>
              <Share2 className="h-4 w-4" /> Share
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label="More actions">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>Meeting</DropdownMenuLabel>
              {capabilities.canEdit && (
                <>
                  <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
                    <Pencil className="h-4 w-4" /> Rename / edit
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => suggestTitle.mutate()}
                    disabled={meeting.stats.segmentCount === 0}
                  >
                    <Wand2 className="h-4 w-4" /> Suggest a title
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem
                onSelect={() => updateMeeting.mutate({ isFavourite: !meeting.isFavourite })}
              >
                <Star className="h-4 w-4" /> {meeting.isFavourite ? 'Remove favourite' : 'Add favourite'}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  void copyToClipboard(`${window.location.origin}/meetings/${meeting._id}`).then(() =>
                    toast.success('Meeting link copied', 'Recipients still need explicit access.'),
                  )
                }
              >
                <Copy className="h-4 w-4" /> Copy meeting link
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Export</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => exportSummary('md')} disabled={!summary}>
                <FileText className="h-4 w-4" /> Summary (.md)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => exportSummary('pdf')} disabled={!summary}>
                <Download className="h-4 w-4" /> Summary (.pdf)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => exportSummary('docx')} disabled={!summary}>
                <FileText className="h-4 w-4" /> Summary (.docx)
              </DropdownMenuItem>
              {capabilities.canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => updateMeeting.mutate({ status: meeting.status === 'archived' ? 'completed' : 'archived' })}
                  >
                    <Archive className="h-4 w-4" /> {meeting.status === 'archived' ? 'Unarchive' : 'Archive'}
                  </DropdownMenuItem>
                  {capabilities.canEdit && summary && (
                    <DropdownMenuItem
                      disabled={busy}
                      title={busy ? 'Wait for recording or processing to finish' : undefined}
                      onSelect={() => deleteSummary.mutate()}
                    >
                      <Trash2 className="h-4 w-4" /> Delete summary
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    destructive
                    disabled={busy}
                    title={busy ? 'Wait for recording or processing to finish' : undefined}
                    onSelect={() => setDeleteOpen(true)}
                  >
                    <Trash2 className="h-4 w-4" /> Delete meeting
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {isLive && (
        <FeatureNotice
          tone="destructive"
          icon={<Mic className="h-4 w-4" />}
          title="This meeting is recording"
          description="Transcript segments are saved as they are finalised. Stop the recording from the live recorder to trigger AI analysis."
          action={
            <Button size="sm" variant="outline" asChild>
              <Link to={`/record?meeting=${meeting._id}`}>Open live recorder</Link>
            </Button>
          }
        />
      )}

      {meeting.ai?.summaryStatus === 'failed' && (
        <FeatureNotice
          tone="warning"
          title="The last summary attempt failed"
          description={meeting.ai.summaryError || 'Open the summary tab to retry generation.'}
          action={
            <Button size="sm" variant="outline" onClick={() => changeTab('summary')}>
              Review summary
            </Button>
          }
        />
      )}

      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList className="w-full justify-start">
          {TABS.map((item) => (
            <TabsTrigger key={item.value} value={item.value}>
              <item.icon className="h-3.5 w-3.5" />
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="mt-4">
          <TabsContent value="overview">
            <OverviewTab bundle={bundle} onNavigate={changeTab} onRefresh={refresh} />
          </TabsContent>
          <TabsContent value="transcript">
            <TranscriptTab bundle={bundle} />
          </TabsContent>
          <TabsContent value="summary">
            <SummaryTab bundle={bundle} onRefresh={refresh} onNavigate={changeTab} />
          </TabsContent>
          <TabsContent value="tasks">
            <TasksTab bundle={bundle} />
          </TabsContent>
          <TabsContent value="chat">
            <ChatTab bundle={bundle} />
          </TabsContent>
          <TabsContent value="insights">
            <InsightsTab bundle={bundle} />
          </TabsContent>
          <TabsContent value="share">
            <ShareTab bundle={bundle} />
          </TabsContent>
        </div>
      </Tabs>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit meeting details</DialogTitle>
            <DialogDescription>Changes are saved to the meeting record and visible to everyone with access.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!title.trim()) return;
              updateMeeting.mutate({ title: title.trim(), description: description.trim() || null });
              setRenameOpen(false);
            }}
          >
            <Field label="Title" htmlFor="meeting-rename">
              <Input
                id="meeting-rename"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
                autoFocus
              />
            </Field>
            <Field label="Description" htmlFor="meeting-description">
              <Textarea
                id="meeting-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                maxLength={4000}
              />
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRenameOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={updateMeeting.isPending} disabled={!title.trim()}>
                Save changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this meeting?</DialogTitle>
            <DialogDescription>
              Transcript, summary and tasks will be removed. You can undo for a few seconds.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => deleteMeeting.mutate()} loading={deleteMeeting.isPending}>
              <Trash2 className="h-4 w-4" /> Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
