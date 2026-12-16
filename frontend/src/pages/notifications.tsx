import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AtSign,
  Bell,
  BellRing,
  CheckCheck,
  CheckCircle2,
  Circle,
  Mail,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { useNotificationStream } from '@/hooks/useMeetingSocket';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Segmented,
  Skeleton,
} from '@/components/ui';
import { PageHeader } from '@/components/common';
import { cn, relativeTime } from '@/lib/utils';
import type { NotificationItem } from '@/lib/types';

function NotificationIcon({ type }: { type: string }) {
  const map: Record<string, React.ReactNode> = {
    meeting_invitation: <UserPlus className="h-4 w-4" />,
    summary_ready: <Sparkles className="h-4 w-4" />,
    task_assigned: <CheckCircle2 className="h-4 w-4" />,
    task_due: <BellRing className="h-4 w-4" />,
    task_overdue: <BellRing className="h-4 w-4" />,
    mention: <AtSign className="h-4 w-4" />,
    email: <Mail className="h-4 w-4" />,
  };
  return <>{map[type] || <Bell className="h-4 w-4" />}</>;
}

const typeTone: Record<string, string> = {
  meeting_invitation: 'bg-accent/10 text-accent',
  summary_ready: 'bg-primary/10 text-primary',
  task_assigned: 'bg-success/10 text-success',
  task_due: 'bg-warning/10 text-warning',
  task_overdue: 'bg-destructive/10 text-destructive',
};

export function NotificationsPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filter, setFilter] = React.useState<'all' | 'unread'>('all');

  const notifications = useQuery({
    queryKey: ['notifications', 'page', filter],
    queryFn: () => api.notifications({ unread: filter === 'unread', limit: 100 }),
  });

  useNotificationStream(() => {
    void notifications.refetch();
    void queryClient.invalidateQueries({ queryKey: ['notifications', 'popover'] });
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const markRead = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: invalidate,
    onError: () => toast.error('Could not mark notification as read'),
  });

  const markAll = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onSuccess: () => {
      invalidate();
      toast.success('All notifications marked as read');
    },
    onError: (error) => toast.error('Could not update notifications', error instanceof Error ? error.message : undefined),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteNotification(id),
    onSuccess: invalidate,
    onError: (error) => toast.error('Could not delete notification', error instanceof Error ? error.message : undefined),
  });

  const clearRead = useMutation({
    mutationFn: () => api.clearReadNotifications(),
    onSuccess: () => {
      invalidate();
      toast.success('Read notifications cleared');
    },
    onError: (error) => toast.error('Could not clear notifications', error instanceof Error ? error.message : undefined),
  });

  const open = async (item: NotificationItem) => {
    if (!item.readAt) await markRead.mutateAsync(item._id).catch(() => undefined);
    const meeting = typeof item.meetingId === 'object' ? item.meetingId : null;
    if (item.type === 'meeting_invitation' && item.data?.inviteUrl) {
      navigate(String(item.data.inviteUrl).replace(window.location.origin, '') || '/notifications');
      return;
    }
    if (meeting) {
      navigate(`/meetings/${meeting._id}${item.type === 'summary_ready' ? '?tab=summary' : ''}`);
    }
  };

  const list = notifications.data?.notifications || [];
  const unread = notifications.data?.unread || 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        description="Summary-ready alerts, invitations, task assignments and deadline reminders. Delivered live over your authenticated session."
        actions={
          <>
            <Segmented
              value={filter}
              onChange={(value) => setFilter(value)}
              options={[
                { value: 'all', label: 'All' },
                { value: 'unread', label: 'Unread' },
              ]}
            />
            <Button variant="outline" size="sm" onClick={() => markAll.mutate()} disabled={!unread}>
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </Button>
            <Button variant="ghost" size="sm" onClick={() => clearRead.mutate()}>
              <Trash2 className="h-3.5 w-3.5" /> Clear read
            </Button>
          </>
        }
      />

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" /> Inbox
            {unread > 0 && <Badge variant="destructive">{unread} unread</Badge>}
          </CardTitle>
          <Badge variant="outline">{list.length} shown</Badge>
        </CardHeader>
        <CardContent>
          {notifications.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-16 w-full" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <EmptyState
              icon={<CheckCheck className="h-5 w-5" />}
              title={filter === 'unread' ? 'No unread notifications' : 'Nothing in your inbox'}
              description={
                filter === 'unread'
                  ? 'You are all caught up. Switch to “All” to review earlier notifications.'
                  : 'Notifications appear here when summaries finish, invitations arrive and deadlines approach.'
              }
            />
          ) : (
            <div className="space-y-1">
              {list.map((item) => {
                const meeting = typeof item.meetingId === 'object' ? item.meetingId : null;
                return (
                  <div
                    key={item._id}
                    className={cn(
                      'group flex items-start gap-3 rounded-xl border border-transparent p-3 transition-colors hover:border-border/70 hover:bg-muted/20',
                      !item.readAt && 'bg-primary/[0.03]',
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                        typeTone[item.type] || 'bg-muted text-muted-foreground',
                      )}
                    >
                      <NotificationIcon type={item.type} />
                    </span>
                    <button type="button" onClick={() => void open(item)} className="min-w-0 flex-1 text-left">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className={cn('text-xs', item.readAt ? 'font-medium text-muted-foreground' : 'font-semibold')}>
                          {item.title}
                        </p>
                        {!item.readAt && <Circle className="h-1.5 w-1.5 fill-primary text-primary" />}
                        <Badge variant="outline" className="px-1 py-0 text-[9px]">
                          {item.type.replace(/_/g, ' ')}
                        </Badge>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-5 text-muted-foreground">{item.message}</p>
                      <p className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground/70">
                        {relativeTime(item.createdAt)}
                        {meeting && <span>· {meeting.title}</span>}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      {!item.readAt && (
                        <button
                          type="button"
                          onClick={() => markRead.mutate(item._id)}
                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label="Mark as read"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => remove.mutate(item._id)}
                        className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        aria-label="Delete notification"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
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
