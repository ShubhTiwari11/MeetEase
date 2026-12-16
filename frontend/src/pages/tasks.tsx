import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Filter,
  ListChecks,
  Plus,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Segmented,
  Select,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { EmptyState, PageHeader, StatCard, TaskRow } from '@/components/common';
import type { Task, TaskPriority, TaskStatus } from '@/lib/types';

const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent'];
const STATUSES: TaskStatus[] = ['todo', 'in_progress', 'done', 'cancelled'];

interface FormState {
  title: string;
  description: string;
  assigneeName: string;
  deadline: string;
  priority: TaskPriority;
  status: TaskStatus;
  meetingId: string;
}

const empty: FormState = {
  title: '',
  description: '',
  assigneeName: '',
  deadline: '',
  priority: 'medium',
  status: 'todo',
  meetingId: '',
};

export function TasksPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = React.useState<'open' | 'all' | 'done'>('open');
  const [priority, setPriority] = React.useState('all');
  const [deadline, setDeadline] = React.useState('all');
  const [search, setSearch] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Task | null>(null);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const summary = useQuery({ queryKey: ['tasks', 'summary'], queryFn: () => api.taskSummary() });

  const tasks = useQuery({
    queryKey: ['tasks', { status, priority, deadline, q: debounced }],
    queryFn: () =>
      api.listTasks({
        status: status === 'all' ? 'all' : status === 'open' ? 'open' : 'done',
        priority: priority === 'all' ? undefined : priority,
        deadline: deadline === 'all' ? undefined : deadline,
        q: debounced || undefined,
        sort: 'priority',
        limit: 200,
      }),
  });

  const meetings = useQuery({
    queryKey: ['meetings', 'task-picker'],
    queryFn: () => api.listMeetings({ limit: 100, sort: 'recent' }),
    staleTime: 60_000,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['meeting'] });
  };

  const updateTask = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.updateTask(id, body),
    onSuccess: () => invalidate(),
    onError: (error) => toast.error('Could not update task', error instanceof Error ? error.message : undefined),
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: () => {
      toast.success('Action item deleted');
      invalidate();
    },
    onError: (error) => toast.error('Could not delete task', error instanceof Error ? error.message : undefined),
  });

  const list = tasks.data || [];
  const open = list.filter((task) => task.status !== 'done' && task.status !== 'cancelled');
  const grouped = {
    overdue: open.filter(
      (task) => task.deadline && new Date(task.deadline).getTime() < Date.now(),
    ),
    dueSoon: open.filter((task) => {
      if (!task.deadline) return false;
      const diff = new Date(task.deadline).getTime() - Date.now();
      return diff >= 0 && diff <= 7 * 24 * 60 * 60 * 1000;
    }),
    noDeadline: open.filter((task) => !task.deadline),
    done: list.filter((task) => task.status === 'done'),
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Action items"
        description="Every action item across your meetings, with owners, deadlines and priorities. AI-extracted items are labelled."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New action item
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Open items"
          value={summary.data?.pending ?? '—'}
          icon={<ListChecks className="h-4 w-4" />}
          hint={summary.data ? `${summary.data.total} total tracked` : 'Loading task summary'}
        />
        <StatCard
          label="Overdue"
          value={summary.data?.overdue ?? '—'}
          icon={<CalendarClock className="h-4 w-4" />}
          accent="warning"
          hint="Past their stored deadline"
        />
        <StatCard
          label="Due soon"
          value={summary.data?.dueSoon ?? '—'}
          icon={<TrendingUp className="h-4 w-4" />}
          accent="accent"
          hint="Next 7 days"
        />
        <StatCard
          label="Completed"
          value={summary.data?.completed ?? '—'}
          icon={<CheckCircle2 className="h-4 w-4" />}
          accent="success"
          hint="Marked done across meetings"
        />
      </div>

      <Card>
        <CardHeader className="flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <CheckSquare className="h-4 w-4 text-accent" />
            <CardTitle>Task board</CardTitle>
            <Badge variant="outline">{list.length} shown</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search tasks…"
                className="h-9 w-full pl-9 sm:w-48"
              />
            </div>
            <Segmented
              value={status}
              onChange={(value) => setStatus(value)}
              options={[
                { value: 'open', label: 'Open' },
                { value: 'all', label: 'All' },
                { value: 'done', label: 'Done' },
              ]}
            />
            <Select value={priority} onChange={(event) => setPriority(event.target.value)} className="h-9 w-32">
              <option value="all">Any priority</option>
              {PRIORITIES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </Select>
            <Select value={deadline} onChange={(event) => setDeadline(event.target.value)} className="h-9 w-32">
              <option value="all">Any deadline</option>
              <option value="overdue">Overdue</option>
              <option value="today">Today</option>
              <option value="week">This week</option>
              <option value="none">No deadline</option>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {tasks.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <EmptyState
              icon={<Filter className="h-5 w-5" />}
              title="No action items match"
              description="Clear the filters or create an action item manually. AI-extracted items appear after a meeting is analysed."
              action={
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Create item
                </Button>
              }
            />
          ) : (
            <div className="space-y-5">
              {status !== 'done' && grouped.overdue.length > 0 && (
                <section>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-destructive">
                    <CalendarClock className="h-3 w-3" /> Overdue ({grouped.overdue.length})
                  </p>
                  <div className="space-y-0.5">
                    {grouped.overdue.map((task) => (
                      <TaskRow
                        key={task._id}
                        task={task}
                        onToggle={(item) => updateTask.mutate({ id: item._id, body: { status: 'done' } })}
                        onEdit={setEditing}
                        onDelete={(item) => deleteTask.mutate(item._id)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {status !== 'done' && grouped.dueSoon.length > 0 && (
                <section>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-warning">
                    <CalendarClock className="h-3 w-3" /> Due in the next 7 days ({grouped.dueSoon.length})
                  </p>
                  <div className="space-y-0.5">
                    {grouped.dueSoon.map((task) => (
                      <TaskRow
                        key={task._id}
                        task={task}
                        onToggle={(item) => updateTask.mutate({ id: item._id, body: { status: 'done' } })}
                        onEdit={setEditing}
                        onDelete={(item) => deleteTask.mutate(item._id)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {status !== 'done' && grouped.noDeadline.length > 0 && (
                <section>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    No deadline ({grouped.noDeadline.length})
                  </p>
                  <div className="space-y-0.5">
                    {grouped.noDeadline.map((task) => (
                      <TaskRow
                        key={task._id}
                        task={task}
                        onToggle={(item) => updateTask.mutate({ id: item._id, body: { status: 'done' } })}
                        onEdit={setEditing}
                        onDelete={(item) => deleteTask.mutate(item._id)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {status !== 'open' && grouped.done.length > 0 && (
                <section>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-success">
                    <CheckCircle2 className="h-3 w-3" /> Completed ({grouped.done.length})
                  </p>
                  <div className="space-y-0.5">
                    {grouped.done.map((task) => (
                      <TaskRow
                        key={task._id}
                        task={task}
                        onToggle={(item) => updateTask.mutate({ id: item._id, body: { status: 'todo' } })}
                        onEdit={setEditing}
                        onDelete={(item) => deleteTask.mutate(item._id)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {status === 'open' && open.length === 0 && (
                <div className="rounded-xl border border-success/25 bg-success/[0.05] px-4 py-8 text-center">
                  <CheckCircle2 className="mx-auto h-6 w-6 text-success" />
                  <p className="mt-2 text-sm font-medium">Nothing open</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Every tracked item is done or cancelled. Switch to “All” to review history.
                  </p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <TaskEditorDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        meetings={meetings.data || []}
        onSaved={invalidate}
      />
      <TaskEditorDialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
        meetings={meetings.data || []}
        task={editing}
        onSaved={() => {
          setEditing(null);
          invalidate();
        }}
      />
    </div>
  );
}

function TaskEditorDialog({
  open,
  onOpenChange,
  meetings,
  task,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meetings: Array<{ _id: string; title: string }>;
  task?: Task | null;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = React.useState<FormState>(empty);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    if (task) {
      const meetingId =
        typeof task.meetingId === 'object' && task.meetingId ? task.meetingId._id : typeof task.meetingId === 'string' ? task.meetingId : '';
      setForm({
        title: task.title,
        description: task.description || '',
        assigneeName: task.assigneeName || '',
        deadline: task.deadline ? new Date(task.deadline).toISOString().slice(0, 10) : '',
        priority: task.priority,
        status: task.status,
        meetingId,
      });
    } else {
      setForm(empty);
    }
  }, [open, task]);

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        assigneeName: form.assigneeName.trim() || undefined,
        priority: form.priority,
        status: form.status,
        deadline: form.deadline ? new Date(`${form.deadline}T12:00:00`).toISOString() : null,
      };
      if (task) {
        await api.updateTask(task._id, body);
        return;
      }
      if (form.meetingId) body.meetingId = form.meetingId;
      await api.createTask(body);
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
          <DialogTitle>{task ? 'Edit action item' : 'New action item'}</DialogTitle>
          <DialogDescription>
            Action items can stand alone or be attached to a meeting. Deadlines are real dates used for reminders.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!form.title.trim()) return setError('A title is required.');
            save.mutate();
          }}
        >
          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          <Field label="Title" htmlFor="global-task-title">
            <Input
              id="global-task-title"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="Send the revised launch plan"
              maxLength={300}
              autoFocus
            />
          </Field>
          <Field label="Description" htmlFor="global-task-desc">
            <Textarea
              id="global-task-desc"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              rows={2}
              maxLength={4000}
            />
          </Field>
          {!task && (
            <Field label="Meeting (optional)" htmlFor="global-task-meeting">
              <Select
                id="global-task-meeting"
                value={form.meetingId}
                onChange={(event) => setForm({ ...form, meetingId: event.target.value })}
              >
                <option value="">Standalone task</option>
                {meetings.map((meeting) => (
                  <option key={meeting._id} value={meeting._id}>
                    {meeting.title}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Assignee" htmlFor="global-task-assignee">
              <Input
                id="global-task-assignee"
                value={form.assigneeName}
                onChange={(event) => setForm({ ...form, assigneeName: event.target.value })}
                maxLength={120}
              />
            </Field>
            <Field label="Deadline" htmlFor="global-task-deadline">
              <Input
                id="global-task-deadline"
                type="date"
                value={form.deadline}
                onChange={(event) => setForm({ ...form, deadline: event.target.value })}
              />
            </Field>
            <Field label="Priority" htmlFor="global-task-priority">
              <Select
                id="global-task-priority"
                value={form.priority}
                onChange={(event) => setForm({ ...form, priority: event.target.value as TaskPriority })}
              >
                {PRIORITIES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status" htmlFor="global-task-status">
              <Select
                id="global-task-status"
                value={form.status}
                onChange={(event) => setForm({ ...form, status: event.target.value as TaskStatus })}
              >
                {STATUSES.map((item) => (
                  <option key={item} value={item}>
                    {item.replace('_', ' ')}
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
