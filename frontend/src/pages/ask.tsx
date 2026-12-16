import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import {
  ArrowUp,
  BookOpen,
  Bot,
  CheckSquare,
  FileText,
  Search,
  Sparkles,
  User,
  Wand2,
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
  Input,
  Skeleton,
} from '@/components/ui';
import { FeatureNotice, PageHeader, ProviderBadge, StatusBadge } from '@/components/common';
import { formatClock, formatDuration, relativeTime } from '@/lib/utils';
import type { ChatMessage, SearchResults } from '@/lib/types';

interface LocalMessage extends ChatMessage {
  pending?: boolean;
}

const EXAMPLES = [
  'What did we decide about the launch date across all meetings?',
  'Which action items are still open and who owns them?',
  'Summarise the recurring customer objections.',
  'What risks have been raised more than once?',
];

export function AskPage() {
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const [input, setInput] = React.useState(searchParams.get('q') || '');
  const [searchQuery, setSearchQuery] = React.useState(searchParams.get('q') || '');
  const [messages, setMessages] = React.useState<LocalMessage[]>([]);
  const [results, setResults] = React.useState<SearchResults | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState<string | null>(null);
  const endRef = React.useRef<HTMLDivElement | null>(null);

  const runSearch = React.useCallback(async (query: string) => {
    if (!query.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const data = await api.search(query.trim(), 8);
      setResults(data);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  }, []);

  React.useEffect(() => {
    if (searchParams.get('q')) void runSearch(searchParams.get('q')!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const ask = useMutation({
    mutationFn: async (question: string) => {
      const history = messages
        .filter((message) => !message.pending)
        .slice(-8)
        .map((message) => ({ role: message.role, content: message.content }));
      return api.crossChat(question, history);
    },
    onSuccess: (result) => {
      setMessages((prev) => [
        ...prev.filter((message) => !message.pending),
        { ...result.message, createdAt: result.message.createdAt || new Date().toISOString() },
      ]);
    },
    onError: (error) => {
      setMessages((prev) => prev.filter((message) => !message.pending));
      toast.error('Could not answer', error instanceof Error ? error.message : undefined);
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const question = input.trim();
    if (!question || ask.isPending) return;
    setInput('');
    setMessages((prev) => [
      ...prev,
      {
        _id: `local-${Date.now()}`,
        role: 'user',
        content: question,
        createdAt: new Date().toISOString(),
      },
      {
        _id: `pending-${Date.now()}`,
        role: 'assistant',
        content: '',
        pending: true,
        createdAt: new Date().toISOString(),
      },
    ]);
    ask.mutate(question);
  };

  const totalResults = results
    ? results.meetings.length + results.transcripts.length + results.tasks.length + results.summaries.length
    : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={
          <span className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-primary" /> Cross-meeting intelligence
          </span>
        }
        title="Ask MeetEase"
        description="Ask a question across every meeting you can access, or search transcripts, tasks and summaries. Answers cite the transcript segments they use."
      />

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card className="flex h-[calc(100dvh-14rem)] min-h-[520px] flex-col">
          <CardHeader className="flex-row items-center justify-between space-y-0 border-b border-border/60 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-primary" /> Workspace chat
              </CardTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Scoped to meetings you own or participate in. No other workspace data is used.
              </p>
            </div>
            {messages.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setMessages([])}>
                Clear chat
              </Button>
            )}
          </CardHeader>
          <CardContent className="flex-1 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Wand2 className="h-5 w-5" />
                </span>
                <div>
                  <p className="font-display text-sm font-semibold">Ask across your meeting library</p>
                  <p className="mt-1 max-w-md text-xs leading-6 text-muted-foreground">
                    This chat is stateless and private: it uses saved transcript text from meetings you can access.
                    Citations point back to the exact meeting and timestamp.
                  </p>
                </div>
                <div className="grid w-full max-w-lg gap-1.5 sm:grid-cols-2">
                  {EXAMPLES.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setInput(example)}
                      className="rounded-xl border border-border/70 px-3 py-2 text-left text-[11px] leading-4 text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {messages.map((message) =>
                  message.pending ? (
                    <div key={message._id} className="flex gap-2.5">
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Bot className="h-3.5 w-3.5" />
                      </span>
                      <div className="flex items-center gap-2 rounded-2xl border border-border/70 bg-surface/60 px-3.5 py-3 text-xs text-muted-foreground">
                        <span className="flex gap-1">
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.2s]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.1s]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" />
                        </span>
                        Searching your meetings…
                      </div>
                    </div>
                  ) : (
                    <div key={message._id} className={`flex gap-2.5 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}>
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                          message.role === 'assistant' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {message.role === 'assistant' ? <Bot className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />}
                      </span>
                      <div className={`min-w-0 max-w-[85%] ${message.role === 'user' ? 'text-right' : ''}`}>
                        <div
                          className={`inline-block rounded-2xl px-3.5 py-2.5 text-left ${
                            message.role === 'assistant'
                              ? 'border border-border/70 bg-surface/60 text-[15px] leading-7 text-foreground/90'
                              : 'bg-primary text-[14px] leading-6 text-primary-foreground'
                          }`}
                        >
                          {message.content.split('\n').map((line, index) =>
                            line.trim() ? (
                              <p key={index} className={index > 0 ? 'mt-2' : undefined}>
                                {line}
                              </p>
                            ) : null,
                          )}
                        </div>
                        {message.role === 'assistant' && message.provider && (
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <ProviderBadge provider={message.provider} />
                            <span className="text-[12px] text-muted-foreground">{relativeTime(message.createdAt)}</span>
                          </div>
                        )}
                        {message.citations && message.citations.length > 0 && (
                          <div className="mt-2 space-y-1.5 text-left">
                            {message.citations.map((citation, index) => (
                              <Link
                                key={index}
                                to={`/meetings/${citation.meetingId}`}
                                className="block rounded-lg border border-border/60 bg-background/40 px-2.5 py-2 transition-colors hover:border-primary/30"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-primary">
                                  <span className="font-mono">{formatClock(citation.timestamp)}</span>
                                  <span>{citation.speaker}</span>
                                  {citation.meetingTitle && <span className="text-muted-foreground">· {citation.meetingTitle}</span>}
                                </div>
                                <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">
                                  “{citation.quote}”
                                </p>
                              </Link>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ),
                )}
                <div ref={endRef} />
              </div>
            )}
          </CardContent>
          <div className="border-t border-border/60 p-3">
            <form onSubmit={submit} className="flex items-end gap-2">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    submit(event);
                  }
                }}
                placeholder="Ask across all your meetings…"
                rows={1}
                className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-input bg-surface/60 px-3 py-2.5 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
              />
              <Button type="submit" size="icon" className="h-10 w-10" disabled={!input.trim() || ask.isPending} aria-label="Ask">
                <ArrowUp className="h-4 w-4" />
              </Button>
            </form>
            <p className="mt-1.5 px-1 text-[10px] text-muted-foreground">
              Cross-meeting answers are grounded in stored transcripts and may be incomplete. Verify citations.
            </p>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Search className="h-4 w-4 text-accent" /> Search workspace
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSearchQuery(input);
                  void runSearch(input);
                }}
              >
                <Input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search titles, transcripts, tasks…"
                  className="h-9"
                />
                <Button type="submit" size="sm" variant="outline" loading={searching}>
                  Search
                </Button>
              </form>

              {searchError && <p className="text-[11px] text-destructive">{searchError}</p>}
              {searching && (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              )}

              {!searching && results && (
                <div className="space-y-3">
                  <p className="text-[11px] text-muted-foreground">
                    {totalResults} result{totalResults === 1 ? '' : 's'} across meetings, transcripts, tasks and summaries.
                  </p>

                  {results.meetings.length > 0 && (
                    <div>
                      <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <BookOpen className="h-3 w-3" /> Meetings
                      </p>
                      {results.meetings.map((meeting) => (
                        <Link
                          key={meeting.id}
                          to={`/meetings/${meeting.id}`}
                          className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/40"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] font-medium">{meeting.title}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {relativeTime(meeting.date)} · {formatDuration(meeting.durationMs)}
                            </p>
                          </div>
                          <StatusBadge status={meeting.status} />
                        </Link>
                      ))}
                    </div>
                  )}

                  {results.transcripts.length > 0 && (
                    <div>
                      <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <FileText className="h-3 w-3" /> Transcript matches
                      </p>
                      {results.transcripts.slice(0, 6).map((segment) => (
                        <Link
                          key={`${segment.meetingId}-${segment.id}`}
                          to={`/meetings/${segment.meetingId}?tab=transcript`}
                          className="block rounded-lg px-2 py-1.5 hover:bg-muted/40"
                        >
                          <p className="truncate text-[10px] font-medium text-primary">
                            {segment.meetingTitle} · {formatClock(segment.startTime)}
                          </p>
                          <p className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">{segment.text}</p>
                        </Link>
                      ))}
                    </div>
                  )}

                  {results.tasks.length > 0 && (
                    <div>
                      <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <CheckSquare className="h-3 w-3" /> Action items
                      </p>
                      {results.tasks.map((task) => (
                        <div key={task.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] hover:bg-muted/40">
                          <span className="min-w-0 flex-1 truncate">{task.title}</span>
                          <Badge variant="outline">{task.status}</Badge>
                        </div>
                      ))}
                    </div>
                  )}

                  {results.summaries.length > 0 && (
                    <div>
                      <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <Sparkles className="h-3 w-3" /> Summary matches
                      </p>
                      {results.summaries.map((summary) => (
                        <Link
                          key={summary.meetingId}
                          to={`/meetings/${summary.meetingId}?tab=summary`}
                          className="block rounded-lg px-2 py-1.5 hover:bg-muted/40"
                        >
                          <p className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">{summary.snippet}</p>
                        </Link>
                      ))}
                    </div>
                  )}

                  {totalResults === 0 && (
                    <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-[11px] text-muted-foreground">
                      No matches. Try a different phrase.
                    </p>
                  )}
                </div>
              )}

              {!results && !searching && (
                <p className="text-[11px] leading-5 text-muted-foreground">
                  Search runs against real stored data: meeting titles, transcript text, action items and summaries.
                </p>
              )}
            </CardContent>
          </Card>

          <FeatureNotice
            tone="info"
            title="Answers are grounded, not omniscient"
            description="The assistant only receives transcript text from meetings you can access. If it cannot find evidence, it should say so instead of inventing an answer."
          />
        </div>
      </div>
    </div>
  );
}
