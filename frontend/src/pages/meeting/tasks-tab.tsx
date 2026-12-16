import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ListChecks,
  Plus,
  RefreshCw,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Select,
  Textarea,
} from '@/components/ui';
import { EmptyState, FeatureNotice, TaskRow } from '@/components/common';
import type { MeetingDetailBundle, Task, TaskPriority, TaskStatus } from '@/lib/types';

const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent'];
const STATUSES: TaskStatus[] = ['todo', 'in_progress', 'done', 'cancelled'];

interface TaskFormState {
  title: string;
  description: string;
  assigneeName: string;
  deadline: string;
  priority: TaskPriority;
  status: TaskStatus;
}

const emptyForm: TaskFormState = {
  title: '',
  description: '',
  assigneeName: '',
  deadline: '',
  priority: 'medium',
  status: 'todo',
};

function toForm(task: Task): TaskFormState {
  return {
    title: task.title,
    description: task.description || '',
    assigneeName: task.assigneeName || '',
    deadline: task.deadline ? new Date(task.deadline).toISOString().slice(0, 10) : '',
    priority: task.priority,
    status: task.status,
  };
}

export function TasksTab({ bundle }: { bundle: MeetingDetailBundle }) {
  const { meeting, capabilities } = bundle;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = React.useState<'open' | 'all'>('open');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editingTask, setEditingTask] = React.useState<Task | null>(null);
  const [extracting, setExtracting] = React.useState(false);

  const tasks = React.useMemo(() => {
    const sorted = [...bundle.tasks].sort((a, b) => {
      const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
      return rank[a.priority] - rank[b.priority];
    });
    if (filter === 'open') return sorted.filter((task) => task.status !== 'done' && task.status !== 'cancelled');
    return sorted;
  }, [bundle.tasks, filter]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id] });
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const updateTask = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.updateTask(id, body),
    onSuccess: () => invalidate(),
    onError: (error) => toast.error('Could not update task', error instanceof Error ? error.message : undefined),
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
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
              await api.restoreTask(id);
              invalidate();
            } catch {
              toast.error('Could not undo', 'The action item could not be restored.');
            }
          },
        },
      });
    },
    onError: (error) => toast.error('Could not delete task', error instanceof Error ? error.message : undefined),
  });

  const extract = async () => {
    setExtracting(true);
    try {
      const result = await api.extractTasks(meeting._id, true);
      const summary = `${result.created} new, ${result.skipped} duplicates skipped · ${result.provider}`;
      if (result.provider === 'heuristic' && result.error) {
        toast.warning('Gemini unavailable — heuristic extraction used', `${summary}. ${result.error}`);
      } else {
        toast.success('Action items extracted', summary);
      }
      invalidate();
    } catch (error) {
      toast.error('Could not extract tasks', error instanceof Error ? error.message : undefined);
    } finally {
      setExtracting(false);
    }
  };

  const pending = bundle.tasks.filter((task) => task.status !== 'done' && task.status !== 'cancelled').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-medium">Tasks</h2>
          {pending > 0 && <span className="text-xs text-muted-foreground">{pending} open</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={filter} onChange={(event) => setFilter(event.target.value as 'open' | 'all')} className="h-9 w-32">
            <option value="open">Open</option>
            <option value="all">All</option>
          </Select>
          {capabilities.canEdit && (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={extract}
                loading={extracting}
                disabled={meeting.stats.segmentCount === 0}
              >
                {!extracting && <Sparkles className="h-3.5 w-3.5" />} Re-extract
              </Button>
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Add
              </Button>
            </>
          )}
        </div>
      </div>

      {!capabilities.canEdit && (
        <FeatureNotice
          tone="info"
          title="Read-only action items"
          description="Only the owner or an editor can change these items."
        />
      )}

      <Card>
        <CardContent className="pt-5">
          {tasks.length ? (
            <div className="space-y-0.5">
              {tasks.map((task) => (
                <TaskRow
                  key={task._id}
                  task={task}
                  onToggle={
                    capabilities.canEdit
                      ? (item) =>
                          updateTask.mutate({
                            id: item._id,
                            body: { status: item.status === 'done' ? 'todo' : 'done' },
                          })
                      : undefined
                  }
                  onEdit={capabilities.canEdit ? (item) => setEditingTask(item) : undefined}
                  onDelete={capabilities.canEdit ? (item) => deleteTask.mutate(item._id) : undefined}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5" />}
              title={bundle.tasks.length ? 'Nothing open' : 'No action items yet'}
              description={
                bundle.tasks.length
                  ? 'Every item is completed or cancelled.'
                  : 'Extract from the transcript, or add one manually.'
              }
              action={
                capabilities.canEdit ? (
                  <div className="flex gap-2">
                    {meeting.stats.segmentCount > 0 && (
                      <Button size="sm" variant="outline" onClick={extract} loading={extracting}>
                        <Wand2 className="h-3.5 w-3.5" /> Extract
                      </Button>
                    )}
                    <Button size="sm" onClick={() => setCreateOpen(true)}>
                      <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                ) : undefined
              }
            />
          )}
        </CardContent>
      </Card>

      <TaskDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        meetingId={meeting._id}
        onSaved={invalidate}
      />
      <TaskDialog
        open={Boolean(editingTask)}
        onOpenChange={(open) => !open && setEditingTask(null)}
        meetingId={meeting._id}
        task={editingTask}
        onSaved={() => {
          setEditingTask(null);
          invalidate();
        }}
      />
    </div>
  );
}

function TaskDialog({
  open,
  onOpenChange,
  meetingId,
  task,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meetingId: string;
  task?: Task | null;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = React.useState<TaskFormState>(emptyForm);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setForm(task ? toForm(task) : emptyForm);
      setError(null);
    }
  }, [open, task]);

  const save = useMutation({
    mutationFn: async () => {
      const assigneeName = form.assigneeName.trim();
      const body: Record<string, unknown> = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        // On edit, an empty string explicitly clears the old assignee.
        assigneeName: task ? assigneeName : assigneeName || undefined,
        priority: form.priority,
        status: form.status,
        deadline: form.deadline ? new Date(`${form.deadline}T12:00:00`).toISOString() : undefined,
      };
      if (task) return api.updateTask(task._id, body);
      return api.createTask({ ...body, meetingId });
    },
    onSuccess: () => {
      toast.success(task ? 'Action item updated' : 'Action item created');
      onOpenChange(false);
      onSaved();
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Could not save the action item.'),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{task ? 'Edit action item' : 'Add an action item'}</DialogTitle>
          <DialogDescription>
            Manual items are marked as manually created. Deadlines are stored as real dates.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!form.title.trim()) return setError('A title is required.');
            setError(null);
            save.mutate();
          }}
        >
          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          <Field label="Title" htmlFor="task-title">
            <Input
              id="task-title"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="Fix billing retry idempotency"
              maxLength={300}
              autoFocus
            />
          </Field>
          <Field label="Description" htmlFor="task-description">
            <Textarea
              id="task-description"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              rows={3}
              maxLength={4000}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Assignee" htmlFor="task-assignee">
              <Input
                id="task-assignee"
                value={form.assigneeName}
                onChange={(event) => setForm({ ...form, assigneeName: event.target.value })}
                placeholder="Ravi"
                maxLength={120}
              />
            </Field>
            <Field label="Deadline" htmlFor="task-deadline">
              <Input
                id="task-deadline"
                type="date"
                value={form.deadline}
                onChange={(event) => setForm({ ...form, deadline: event.target.value })}
              />
            </Field>
            <Field label="Priority" htmlFor="task-priority">
              <Select
                id="task-priority"
                value={form.priority}
                onChange={(event) => setForm({ ...form, priority: event.target.value as TaskPriority })}
              >
                {PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {priority}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status" htmlFor="task-status">
              <Select
                id="task-status"
                value={form.status}
                onChange={(event) => setForm({ ...form, status: event.target.value as TaskStatus })}
              >
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status.replace('_', ' ')}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {task ? <RefreshCw className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {task ? 'Save changes' : 'Create item'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
