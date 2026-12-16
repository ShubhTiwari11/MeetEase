import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, CheckSquare, CornerDownLeft, Home, MessageSquareText, Search } from 'lucide-react';
import { Dialog, DialogContent, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { cn, relativeTime } from '@/lib/utils';
import type { Meeting } from '@/lib/types';

const NAV = [
  { to: '/dashboard', label: 'Home', icon: Home },
  { to: '/library', label: 'Meetings', icon: BookOpen },
  { to: '/tasks', label: 'Tasks', icon: CheckSquare },
  { to: '/ask', label: 'Ask AI', icon: MessageSquareText },
];

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = React.useState('');
  const { data: meetings = [] } = useQuery({
    queryKey: ['meetings', 'palette'],
    queryFn: () => api.listMeetings({ limit: 6, sort: 'recent' }),
    enabled: open,
  });

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const q = query.trim().toLowerCase();
  const navMatches = NAV.filter((item) => !q || item.label.toLowerCase().includes(q));
  const meetingMatches = meetings
    .filter((meeting: Meeting) => !q || meeting.title.toLowerCase().includes(q))
    .slice(0, 5);

  const go = (to: string) => {
    onOpenChange(false);
    navigate(to);
  };

  const submit = () => {
    if (q) {
      onOpenChange(false);
      navigate(`/ask?q=${encodeURIComponent(query.trim())}`);
      return;
    }
    if (navMatches[0]) go(navMatches[0].to);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showClose={false} className="max-w-xl gap-0 p-0">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex items-center gap-2 border-b border-border/70 px-4">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search meetings or ask a question…"
              className="h-12 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
              aria-label="Command palette search"
            />
            <span className="kbd">Esc</span>
          </div>
        </form>

        <div className="max-h-[22rem] overflow-y-auto p-2">
          {navMatches.length > 0 && (
            <div className="mb-1">
              <p className="px-2 py-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
                Go to
              </p>
              {navMatches.map((item) => (
                <button
                  key={item.to}
                  type="button"
                  onClick={() => go(item.to)}
                  className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted/60"
                >
                  <item.icon className="h-4 w-4 text-muted-foreground" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}

          {meetingMatches.length > 0 && (
            <div>
              <p className="px-2 py-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
                Meetings
              </p>
              {meetingMatches.map((meeting: Meeting) => (
                <button
                  key={meeting._id}
                  type="button"
                  onClick={() => go(`/meetings/${meeting._id}`)}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/60"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{meeting.title}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {relativeTime(meeting.startedAt || meeting.updatedAt)}
                    </span>
                  </span>
                  <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                </button>
              ))}
            </div>
          )}

          {!navMatches.length && !meetingMatches.length && (
            <button
              type="button"
              onClick={submit}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-2.5 py-3 text-left text-sm transition-colors hover:bg-muted/60',
              )}
            >
              <MessageSquareText className="h-4 w-4 text-primary" />
              <span>
                Ask AI about <span className="font-medium">“{query.trim()}”</span>
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/70 px-4 py-2 text-[11px] text-muted-foreground">
          <span>Search meetings or ask MeetEase</span>
          <span className="flex items-center gap-1">
            <span className="kbd">⌘</span>
            <span className="kbd">K</span>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
