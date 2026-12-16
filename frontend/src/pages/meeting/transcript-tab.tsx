import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AudioLines,
  Check,
  Download,
  FileJson,
  FileText,
  Pencil,
  Search,
  Subtitles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Input,
  Skeleton,
} from '@/components/ui';
import { EmptyState, FeatureNotice } from '@/components/common';
import { downloadFile, formatClock, titleCase } from '@/lib/utils';
import type { MeetingDetailBundle, Segment, Speaker } from '@/lib/types';

function downloadExport(
  blob: Blob,
  filename: string,
  toast: ReturnType<typeof useToast>,
) {
  downloadFile(blob, filename);
  toast.success('Export ready', filename);
}

export function TranscriptTab({ bundle }: { bundle: MeetingDetailBundle }) {
  const { meeting, capabilities, role } = bundle;
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchInput, setSearchInput] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [speakerFilter, setSpeakerFilter] = React.useState('');
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState('');
  const [renamingSpeaker, setRenamingSpeaker] = React.useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = React.useState('');

  React.useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const transcript = useQuery({
    queryKey: ['meeting', meeting._id, 'transcript', { search, speakerFilter }],
    queryFn: () =>
      api.transcript(meeting._id, {
        search: search || undefined,
        speakerId: speakerFilter || undefined,
        limit: 1000,
      }),
    enabled: meeting.stats.segmentCount > 0,
  });

  const segments = transcript.data?.segments || [];
  const speakers = transcript.data?.speakers?.length ? transcript.data.speakers : bundle.speakers;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id, 'transcript'] });
    void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id] });
  };

  const updateSegment = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) =>
      api.updateSegment(meeting._id, id, { text }),
    onSuccess: () => {
      setEditingId(null);
      invalidate();
      toast.success('Segment updated');
    },
    onError: (error) => toast.error('Could not update segment', error instanceof Error ? error.message : undefined),
  });

  const deleteSegment = useMutation({
    mutationFn: (id: string) => api.deleteSegment(meeting._id, id),
    onSuccess: () => {
      invalidate();
      toast.success('Segment removed');
    },
    onError: (error) => toast.error('Could not remove segment', error instanceof Error ? error.message : undefined),
  });

  const renameSpeaker = useMutation({
    mutationFn: ({ speakerId, name }: { speakerId: string; name: string }) =>
      api.renameSpeaker(meeting._id, speakerId, name),
    onSuccess: () => {
      setRenamingSpeaker(null);
      invalidate();
      toast.success('Speaker renamed');
    },
    onError: (error) => toast.error('Could not rename speaker', error instanceof Error ? error.message : undefined),
  });

  const exportTranscript = async (format: 'txt' | 'srt' | 'vtt' | 'json') => {
    try {
      const { blob, filename } = await api.exportTranscript(meeting._id, format);
      downloadExport(blob, filename || `${meeting.title}.${format}`, toast);
    } catch (error) {
      toast.error('Export failed', error instanceof Error ? error.message : undefined);
    }
  };

  if (meeting.stats.segmentCount === 0) {
    return (
      <EmptyState
        icon={<AudioLines className="h-5 w-5" />}
        title="No transcript yet"
        description={
          meeting.status === 'recording'
            ? 'The meeting is live. Final transcript segments appear as the speech provider returns them.'
            : 'Record the meeting with transcription enabled, or create a new recording to capture real speech.'
        }
        action={
          <Button asChild size="sm">
            <a href={`/record?meeting=${meeting._id}`}>Open recorder</a>
          </Button>
        }
      />
    );
  }

  const speakerById = new Map<string, Speaker>();
  for (const speaker of speakers) speakerById.set(speaker.speakerId, speaker);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-primary" />
            <CardTitle>Transcript</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search this transcript…"
                className="h-9 w-full pl-9 sm:w-56"
              />
            </div>
            <select
              value={speakerFilter}
              onChange={(event) => setSpeakerFilter(event.target.value)}
              className="h-9 rounded-lg border border-input bg-surface/60 px-3 text-xs outline-none focus:border-primary/60"
              aria-label="Filter by speaker"
            >
              <option value="">All speakers</option>
              {speakers.map((speaker) => (
                <option key={speaker.speakerId} value={speaker.speakerId}>
                  {speaker.displayName}
                </option>
              ))}
            </select>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <Download className="h-3.5 w-3.5" /> Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Transcript format</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => exportTranscript('txt')}>
                  <FileText className="h-4 w-4" /> Plain text (.txt)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportTranscript('srt')}>
                  <Subtitles className="h-4 w-4" /> Subtitles (.srt)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportTranscript('vtt')}>
                  <Subtitles className="h-4 w-4" /> WebVTT (.vtt)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportTranscript('json')}>
                  <FileJson className="h-4 w-4" /> JSON (.json)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </CardHeader>
        <CardContent>
          {!capabilities.canEdit && (
            <FeatureNotice
              tone="info"
              title={`You are viewing as ${role}`}
              description="Viewers can read and export this transcript but cannot edit segments or rename speakers."
            />
          )}

          {speakers.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2 border-b border-border/60 pb-4">
              {speakers.map((speaker) => (
                <div
                  key={speaker.speakerId}
                  className="flex items-center gap-2 rounded-full border border-border/70 py-1 pl-1.5 pr-2 text-[11px]"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: speaker.color }} />
                  {renamingSpeaker === speaker.speakerId ? (
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (speakerDraft.trim()) {
                          renameSpeaker.mutate({ speakerId: speaker.speakerId, name: speakerDraft.trim() });
                        }
                      }}
                    >
                      <Input
                        value={speakerDraft}
                        onChange={(event) => setSpeakerDraft(event.target.value)}
                        className="h-6 w-28 px-1.5 text-[11px]"
                        autoFocus
                        maxLength={60}
                      />
                      <button type="submit" className="rounded p-0.5 text-success hover:bg-muted">
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted"
                        onClick={() => setRenamingSpeaker(null)}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <span className="font-medium">{speaker.displayName}</span>
                      {capabilities.canEdit && (
                        <button
                          type="button"
                          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                          aria-label={`Rename ${speaker.displayName}`}
                          onClick={() => {
                            setRenamingSpeaker(speaker.speakerId);
                            setSpeakerDraft(speaker.displayName);
                          }}
                        >
                          <Pencil className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {transcript.isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          ) : segments.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" />}
              title={search || speakerFilter ? 'No matching segments' : 'No segments stored'}
              description={
                search || speakerFilter
                  ? 'Try a different search term or clear the speaker filter.'
                  : 'This meeting has no saved transcript text.'
              }
              action={
                search || speakerFilter ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSearchInput('');
                      setSpeakerFilter('');
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-4">
              {segments.map((segment: Segment) => {
                const speaker = speakerById.get(segment.speakerId);
                const color = segment.speakerColor || speaker?.color || '#8B5CF6';
                return (
                  <div key={segment._id} className="group flex gap-3">
                    <button
                      type="button"
                      onClick={() => setSpeakerFilter(speakerFilter === segment.speakerId ? '' : segment.speakerId)}
                      className="mt-2.5 h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                      aria-label={`Filter by ${segment.speakerName || segment.speakerId}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs font-medium" style={{ color }}>
                          {speaker?.displayName || segment.speakerName || titleCase(segment.speakerId)}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground/50">
                          {formatClock(segment.startTime)}
                        </span>
                        {segment.editedAt && (
                          <span className="text-[10px] text-muted-foreground/50">edited</span>
                        )}
                      </div>

                      {editingId === segment._id ? (
                        <div className="mt-1.5 space-y-2">
                          <textarea
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            className="min-h-20 w-full rounded-2xl border border-input bg-surface/60 p-3 text-sm leading-6 outline-none focus:border-primary/60"
                            autoFocus
                          />
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              onClick={() => updateSegment.mutate({ id: segment._id, text: draft.trim() })}
                              disabled={!draft.trim() || draft.trim() === segment.text}
                              loading={updateSegment.isPending}
                            >
                              Save
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p className="mt-1 rounded-2xl rounded-tl-md bg-muted/30 px-4 py-2.5 text-sm leading-6 text-foreground/90">
                          {segment.text}
                        </p>
                      )}
                    </div>
                    {capabilities.canEdit && editingId !== segment._id && (
                      <div className="flex shrink-0 items-start gap-0.5 pt-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                        <button
                          type="button"
                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => {
                            setEditingId(segment._id);
                            setDraft(segment.text);
                          }}
                          aria-label="Edit segment"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => {
                            if (window.confirm('Remove this transcript segment? This cannot be undone.')) {
                              deleteSegment.mutate(segment._id);
                            }
                          }}
                          aria-label="Delete segment"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
