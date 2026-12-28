import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Sparkles,
  Square,
  User,
  Wand2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui';
import { EmptyState, FeatureNotice, ProviderBadge } from '@/components/common';
import { formatClock, relativeTime } from '@/lib/utils';
import type { ChatMessage, MeetingDetailBundle } from '@/lib/types';

function MessageBubble({
  message,
  meetingId,
}: {
  message: ChatMessage;
  meetingId: string;
}) {
  const assistant = message.role === 'assistant';
  return (
    <div className={`flex gap-2.5 ${assistant ? '' : 'flex-row-reverse'}`}>
      <span
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
          assistant ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
        }`}
      >
        {assistant ? <Bot className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />}
      </span>
      <div className={`min-w-0 max-w-[85%] ${assistant ? '' : 'text-right'}`}>
        <div
          className={`inline-block rounded-2xl px-3.5 py-2.5 text-left ${
            assistant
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
        {assistant && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {message.provider && <ProviderBadge provider={message.provider} />}
            {message.createdAt && (
              <span className="text-[12px] text-muted-foreground">{relativeTime(message.createdAt)}</span>
            )}
            {message.error && (
              <span className="flex items-center gap-1 text-[12px] text-destructive">
                <AlertTriangle className="h-3 w-3" /> failed
              </span>
            )}
          </div>
        )}
        {message.citations && message.citations.length > 0 && (
          <div className="mt-2 space-y-1.5 text-left">
            {message.citations.map((citation, index) => (
              <a
                key={`${citation.segmentId}-${index}`}
                href={`/meetings/${citation.meetingId || meetingId}`}
                className="block rounded-lg border border-border/60 bg-background/40 px-2.5 py-2 transition-colors hover:border-primary/30"
              >
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
                  <span className="font-mono">{formatClock(citation.timestamp)}</span>
                  <span>{citation.speaker}</span>
                  {citation.meetingTitle && <span className="text-muted-foreground">· {citation.meetingTitle}</span>}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">“{citation.quote}”</p>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ChatTab({ bundle }: { bundle: MeetingDetailBundle }) {
  const { meeting, capabilities } = bundle;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [input, setInput] = React.useState('');
  const [pending, setPending] = React.useState<ChatMessage | null>(null);
  const endRef = React.useRef<HTMLDivElement | null>(null);

  const history = useQuery({
    queryKey: ['meeting', meeting._id, 'chat'],
    queryFn: () => api.chatHistory(meeting._id),
    enabled: capabilities.canChat,
  });

  const messages = history.data || [];

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, pending]);

  const ask = useMutation({
    mutationFn: async (question: string) => {
      const prior = messages.slice(-8).map((message) => ({
        role: message.role,
        content: message.content,
      }));
      return api.chat(meeting._id, question, prior);
    },
    onSuccess: (result) => {
      setPending(null);
      void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id, 'chat'] });
      void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id] });
      if (result.provider === 'heuristic') {
        toast.info('Answer grounded in transcript', 'Heuristic provider — citations are exact transcript segments.');
      }
    },
    onError: (error) => {
      setPending(null);
      toast.error('Could not answer', error instanceof Error ? error.message : undefined);
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const question = input.trim();
    if (!question || ask.isPending) return;
    setInput('');
    setPending({
      _id: `pending-${Date.now()}`,
      role: 'user',
      content: question,
      createdAt: new Date().toISOString(),
    });
    ask.mutate(question);
  };

  const suggestions = React.useMemo(() => {
    const items: string[] = [];
    const summary = bundle.summary;
    if (summary?.decisions.length) items.push('What exactly was decided, and why?');
    if (summary?.unresolvedQuestions.length) items.push('Which questions are still unresolved?');
    if (bundle.tasks.some((task) => task.status !== 'done')) items.push('Summarise the open action items and owners.');
    if (summary?.problems.length) items.push('What blockers or risks were raised?');
    items.push('Give me a two-sentence recap for someone who missed this meeting.');
    return items.slice(0, 4);
  }, [bundle.summary, bundle.tasks]);

  if (!capabilities.canChat) {
    return (
      <FeatureNotice
        tone="info"
        title="Chat is not available for this role"
        description="Meeting chat is limited to participants with access to the transcript."
      />
    );
  }

  if (meeting.stats.segmentCount === 0) {
    return (
      <EmptyState
        icon={<Sparkles className="h-5 w-5" />}
        title="No transcript to ground answers"
        description="MeetEase answers only from saved transcript segments. Record the meeting first so answers can cite real timestamps."
      />
    );
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[1.7fr_1fr]">
      <Card className="flex h-[calc(100dvh-15rem)] min-h-[480px] flex-col">
        <CardHeader className="flex-row items-center justify-between space-y-0 border-b border-border/60 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" /> Ask AI about this meeting
            </CardTitle>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              LangChain.js RAG retrieves relevant transcript chunks and cites exact segments.
            </p>
          </div>
          {messages.length > 0 && (
            <Badge variant="outline">{messages.length} messages</Badge>
          )}
        </CardHeader>

        <CardContent className="flex-1 overflow-y-auto p-4">
          {history.isLoading ? (
            <div className="space-y-4">
              <Skeleton className="ml-auto h-16 w-2/3 rounded-2xl" />
              <Skeleton className="h-24 w-3/4 rounded-2xl" />
              <Skeleton className="ml-auto h-12 w-1/2 rounded-2xl" />
            </div>
          ) : messages.length === 0 && !pending ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Wand2 className="h-5 w-5" />
              </span>
              <div>
                <p className="font-display text-sm font-semibold">Ask anything about this conversation</p>
                <p className="mt-1 max-w-sm text-xs leading-6 text-muted-foreground">
                  What was decided? Who owns the follow-up? What risks were raised? Answers are retrieved from saved
                  transcript chunks and grounded in the transcript.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setInput(suggestion)}
                    className="rounded-full border border-border px-3 py-1.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((message) => (
                <MessageBubble key={message._id} message={message} meetingId={meeting._id} />
              ))}
              {pending && (
                <>
                  <MessageBubble message={pending} meetingId={meeting._id} />
                  <div className="flex items-center gap-2 pl-9 text-xs text-muted-foreground">
                    <span className="flex gap-1">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.2s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.1s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" />
                    </span>
                    Searching the transcript…
                  </div>
                </>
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
              placeholder="Ask a question about this meeting…"
              rows={1}
              className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-input bg-surface/60 px-3 py-2.5 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
            />
            <Button type="submit" size="icon" className="h-10 w-10" disabled={!input.trim() || ask.isPending} aria-label="Send">
              {ask.isPending ? <Square className="h-3.5 w-3.5" /> : <ArrowUp className="h-4 w-4" />}
            </Button>
          </form>
          <p className="mt-1.5 px-1 text-[10px] text-muted-foreground">
            Answers are generated from transcript text and may contain mistakes. Check the citations.
          </p>
        </div>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Grounded in this meeting</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <div className="flex justify-between">
              <span>Segments available</span>
              <span className="font-medium text-foreground">{meeting.stats.segmentCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Words</span>
              <span className="font-medium text-foreground">{meeting.stats.wordCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Speakers</span>
              <span className="font-medium text-foreground">{meeting.stats.speakerCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Summary</span>
              <span className="font-medium text-foreground">{bundle.summary ? 'available' : 'not generated'}</span>
            </div>
            <div className="flex justify-between">
              <span>Retrieval</span>
              <span className="font-medium text-foreground">LangChain.js RAG</span>
            </div>
          </CardContent>
        </Card>

        {suggestions.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Try asking</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setInput(suggestion)}
                  className="block w-full rounded-lg border border-border/60 px-2.5 py-2 text-left text-[12px] leading-5 transition-colors hover:border-primary/30 hover:bg-muted/30"
                >
                  {suggestion}
                </button>
              ))}
            </CardContent>
          </Card>
        )}

        <FeatureNotice
          tone="info"
          title="How answers are produced"
          description="Transcripts are split into overlapping chunks, embedded with Gemini, stored in MongoDB, and retrieved by relevance for each question. The model answers only from retrieved chunks and cites them. If Gemini is unavailable, a labelled deterministic transcript-retrieval fallback is used."
        />
      </div>
    </div>
  );
}
