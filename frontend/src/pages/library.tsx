import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BookOpen,
  FolderPlus,
  Loader2,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
} from '@/components/ui';
import { NewMeetingDialog } from '@/components/meeting/new-meeting-dialog';
import { cn, formatDuration, relativeTime } from '@/lib/utils';
import type { Folder, Meeting } from '@/lib/types';

function dayBucket(value?: string): 'Today' | 'Yesterday' | 'Earlier' {
  if (!value) return 'Earlier';
  const date = new Date(value);
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = startOfDay(now) - startOfDay(date);
  if (diff <= 0) return 'Today';
  if (diff === 24 * 60 * 60 * 1000) return 'Yesterday';
  return 'Earlier';
}

function ConfirmDelete({
  open,
  title,
  description,
  count,
  loading,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  count?: number;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(value) => !value && onCancel()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm} loading={loading}>
            <Trash2 className="h-3.5 w-3.5" /> Delete{count ? ` ${count}` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LibraryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [folderOpen, setFolderOpen] = React.useState(false);
  const [folderName, setFolderName] = React.useState('');
  const [searchInput, setSearchInput] = React.useState(searchParams.get('q') || '');
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [confirm, setConfirm] = React.useState<{ kind: 'single' | 'bulk'; meeting?: Meeting } | null>(
    null,
  );

  const filter = searchParams.get('filter') || 'all';
  const q = searchParams.get('q') || '';
  const trash = filter === 'trash';
  const folderId = filter.startsWith('folder:') ? filter.slice(7) : '';

  React.useEffect(() => {
    const timer = setTimeout(() => {
      const next = new URLSearchParams(searchParams);
      if (searchInput.trim()) next.set('q', searchInput.trim());
      else next.delete('q');
      setSearchParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const setFilter = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'all') next.delete('filter');
    else next.set('filter', value);
    setSearchParams(next, { replace: true });
    setSelected(new Set());
  };

  const folders = useQuery({ queryKey: ['folders'], queryFn: () => api.folders() });

  const queryParams = React.useMemo(() => {
    const params: Record<string, unknown> = {
      q: q || undefined,
      sort: 'recent',
      limit: 100,
    };
    if (trash) params.deleted = 'true';
    else if (filter === 'favourite') params.favourite = 'true';
    else if (filter === 'shared') params.scope = 'shared';
    else if (filter !== 'all' && !filter.startsWith('folder:')) params.status = filter;
    if (folderId) params.folderId = folderId;
    return params;
  }, [filter, folderId, q, trash]);

  const meetings = useQuery({
    queryKey: ['meetings', queryParams],
    queryFn: () => api.listMeetings(queryParams),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['meetings'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['folders'] });
  };

  const createFolder = useMutation({
    mutationFn: () => api.createFolder({ name: folderName.trim() }),
    onSuccess: (folder) => {
      setFolderOpen(false);
      setFolderName('');
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      toast.success('Folder created', folder.name);
      setFilter(`folder:${folder._id}`);
    },
    onError: (error) =>
      toast.error('Could not create folder', error instanceof Error ? error.message : undefined),
  });

  const regenerate = useMutation({
    mutationFn: (id: string) => api.generateSummary(id, true),
    onSuccess: () => {
      toast.info('Regenerating summary', 'This usually takes a few seconds.');
      invalidate();
    },
    onError: (error) =>
      toast.error('Could not regenerate', error instanceof Error ? error.message : undefined),
  });

  const snapshot = async () => {
    await queryClient.cancelQueries({ queryKey: ['meetings'] });
    return queryClient.getQueriesData<Meeting[]>({ queryKey: ['meetings'] });
  };

  const deleteMeeting = useMutation({
    mutationFn: (id: string) => api.deleteMeeting(id),
    onMutate: async (id) => {
      const snapshotData = await snapshot();
      queryClient.setQueriesData<Meeting[]>({ queryKey: ['meetings'] }, (old) =>
        old?.filter((meeting) => meeting._id !== id),
      );
      return { snapshotData };
    },
    onError: (error, _id, context) => {
      context?.snapshotData.forEach(([key, data]) => queryClient.setQueryData(key, data));
      toast.error('Could not delete meeting', error instanceof Error ? error.message : undefined);
    },
    onSuccess: (_data, id) => {
      invalidate();
      toast.toast({
        kind: 'success',
        title: 'Deleted',
        duration: 6000,
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await api.restoreMeeting(id);
              invalidate();
            } catch {
              toast.error('Could not undo', 'The meeting could not be restored.');
            }
          },
        },
      });
    },
  });

  const bulkDelete = useMutation({
    mutationFn: (ids: string[]) => api.bulkDeleteMeetings(ids),
    onMutate: async (ids) => {
      const snapshotData = await snapshot();
      const set = new Set(ids);
      queryClient.setQueriesData<Meeting[]>({ queryKey: ['meetings'] }, (old) =>
        old?.filter((meeting) => !set.has(meeting._id)),
      );
      return { snapshotData };
    },
    onError: (error, _ids, context) => {
      context?.snapshotData.forEach(([key, data]) => queryClient.setQueryData(key, data));
      toast.error('Could not delete meetings', error instanceof Error ? error.message : undefined);
    },
    onSuccess: (_data, ids) => {
      setSelected(new Set());
      invalidate();
      toast.toast({
        kind: 'success',
        title: `${ids.length} deleted`,
        duration: 6000,
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await Promise.all(ids.map((id) => api.restoreMeeting(id)));
              invalidate();
            } catch {
              toast.error('Could not undo', 'Some meetings could not be restored.');
            }
          },
        },
      });
    },
  });

  const restoreMeeting = useMutation({
    mutationFn: (id: string) => api.restoreMeeting(id),
    onSuccess: () => {
      invalidate();
      toast.success('Meeting restored');
    },
    onError: (error) =>
      toast.error('Could not restore meeting', error instanceof Error ? error.message : undefined),
  });

  const permanentDelete = useMutation({
    mutationFn: (id: string) => api.permanentyDeleteMeeting(id),
    onSuccess: () => {
      invalidate();
      toast.success('Meeting permanently deleted');
    },
    onError: (error) =>
      toast.error('Could not delete meeting', error instanceof Error ? error.message : undefined),
  });

  const list = React.useMemo(() => meetings.data || [], [meetings.data]);
  const groups = React.useMemo(() => {
    const map = new Map<'Today' | 'Yesterday' | 'Earlier', Meeting[]>([
      ['Today', []],
      ['Yesterday', []],
      ['Earlier', []],
    ]);
    for (const meeting of list) {
      map.get(dayBucket(meeting.startedAt || meeting.createdAt))!.push(meeting);
    }
    return map;
  }, [list]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  React.useEffect(() => {
    if (!selected.size) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        setConfirm({ kind: 'bulk' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected.size]);

  const renderRow = (meeting: Meeting) => {
    const checked = selected.has(meeting._id);
    const processing = meeting.ai?.summaryStatus === 'processing' || meeting.status === 'processing';
    return (
      <div
        key={meeting._id}
        className={cn(
          'group flex items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-muted/40',
          checked && 'bg-primary/[0.05]',
        )}
      >
        {!trash && (
          <button
            type="button"
            onClick={() => toggleSelect(meeting._id)}
            aria-label={checked ? 'Deselect meeting' : 'Select meeting'}
            className={cn(
              'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-opacity',
              checked
                ? 'border-primary bg-primary text-primary-foreground opacity-100'
                : 'border-border opacity-0 group-hover:opacity-100',
            )}
          >
            {checked && <span className="block h-1.5 w-1.5 rounded-sm bg-primary-foreground" />}
          </button>
        )}

        <Link to={trash ? '#' : `/meetings/${meeting._id}`} className="min-w-0 flex-1" onClick={(event) => trash && event.preventDefault()}>
          <p className="truncate text-sm font-medium">{meeting.title}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {meeting.summaryPreview || meeting.description || 'No summary yet'}
          </p>
        </Link>

        <div className="hidden shrink-0 items-center gap-3 text-[11px] text-muted-foreground sm:flex">
          <span>{relativeTime(meeting.startedAt || meeting.updatedAt)}</span>
          <span>{formatDuration(meeting.durationMs)}</span>
        </div>

        {processing ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-label="Processing" />
        ) : (
          <ArrowRight className="hidden h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 sm:block" />
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              aria-label="Meeting actions"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {trash ? (
              <>
                <DropdownMenuItem onSelect={() => restoreMeeting.mutate(meeting._id)}>
                  <RotateCcw className="h-4 w-4" /> Restore
                </DropdownMenuItem>
                <DropdownMenuItem destructive onSelect={() => setConfirm({ kind: 'single', meeting })}>
                  <Trash2 className="h-4 w-4" /> Delete permanently
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuItem asChild>
                  <Link to={`/meetings/${meeting._id}`}>
                    <ArrowRight className="h-4 w-4" /> Open
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => regenerate.mutate(meeting._id)}>
                  <Sparkles className="h-4 w-4" /> Regenerate summary
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onSelect={() => setConfirm({ kind: 'single', meeting })}>
                  <Trash2 className="h-4 w-4" /> Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{trash ? 'Trash' : 'Meetings'}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {trash ? 'Deleted meetings stay here briefly, then disappear.' : `${list.length} meeting${list.length === 1 ? '' : 's'}`}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {!trash && (
            <Button variant="ghost" size="icon" onClick={() => setFolderOpen(true)} aria-label="New folder">
              <FolderPlus className="h-4 w-4" />
            </Button>
          )}
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New meeting
          </Button>
        </div>
      </header>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search meetings…"
            className="h-10 pl-10"
            aria-label="Search meetings"
          />
        </div>
        <Select
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="h-10 sm:w-56"
          aria-label="Filter meetings"
        >
          <option value="all">All meetings</option>
          <option value="recording">Recording</option>
          <option value="processing">Processing</option>
          <option value="completed">Completed</option>
          <option value="scheduled">Scheduled</option>
          <option value="archived">Archived</option>
          <option value="favourite">Favourites</option>
          <option value="shared">Shared with me</option>
          <option value="trash">Trash</option>
          {folders.data?.map((folder: Folder) => (
            <option key={folder._id} value={`folder:${folder._id}`}>
              Folder · {folder.name}
            </option>
          ))}
        </Select>
      </div>

      {meetings.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={trash ? <Trash2 className="h-5 w-5" /> : <BookOpen className="h-5 w-5" />}
          title={trash ? 'Trash is empty' : q ? 'No matches' : 'No meetings yet'}
          description={
            trash
              ? 'Deleted meetings appear here for a short window.'
              : q
                ? 'Try a different search.'
                : 'Record a conversation to create your first meeting.'
          }
          action={
            !trash && !q ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> New meeting
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6">
          {(['Today', 'Yesterday', 'Earlier'] as const).map((label) => {
            const items = groups.get(label) || [];
            if (!items.length) return null;
            return (
              <section key={label}>
                <p className="mb-1 px-3 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                  {label}
                </p>
                <div className="divide-y divide-border/40">{items.map(renderRow)}</div>
              </section>
            );
          })}
        </div>
      )}

      {selected.size > 0 && (
        <div className="fixed bottom-20 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-border/60 bg-card px-4 py-2.5 shadow-2xl lg:bottom-8">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            Cancel
          </Button>
          <Button variant="destructive" size="sm" onClick={() => setConfirm({ kind: 'bulk' })}>
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </Button>
        </div>
      )}

      <NewMeetingDialog open={createOpen} onOpenChange={setCreateOpen} />

      <ConfirmDelete
        open={Boolean(confirm)}
        count={confirm?.kind === 'bulk' ? selected.size : undefined}
        title={
          confirm?.kind === 'bulk'
            ? `Delete ${selected.size} meeting${selected.size === 1 ? '' : 's'}?`
            : trash
              ? 'Delete this meeting permanently?'
              : 'Delete this meeting?'
        }
        description={
          confirm?.kind === 'bulk'
            ? 'This removes their transcripts, summaries and tasks.'
            : trash
              ? 'This cannot be undone.'
              : 'You can undo this for a few seconds.'
        }
        loading={deleteMeeting.isPending || bulkDelete.isPending || permanentDelete.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm?.kind === 'bulk') {
            bulkDelete.mutate([...selected], { onSettled: () => setConfirm(null) });
          } else if (confirm?.meeting) {
            if (trash) permanentDelete.mutate(confirm.meeting._id, { onSettled: () => setConfirm(null) });
            else deleteMeeting.mutate(confirm.meeting._id, { onSettled: () => setConfirm(null) });
          }
        }}
      />

      <Dialog open={folderOpen} onOpenChange={setFolderOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New folder</DialogTitle>
            <DialogDescription>Folders organise meetings. Deleting a folder never deletes meetings.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (folderName.trim()) createFolder.mutate();
            }}
          >
            <Field label="Folder name" htmlFor="folder-name">
              <Input
                id="folder-name"
                value={folderName}
                onChange={(event) => setFolderName(event.target.value)}
                placeholder="Customer discovery"
                maxLength={80}
                autoFocus
              />
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setFolderOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createFolder.isPending} disabled={!folderName.trim()}>
                Create folder
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
