import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  HelpCircle,
  Info,
  ListChecks,
  Mail,
  MessageSquareQuote,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  Target,
  Terminal,
  Wand2,
  X,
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Textarea,
  Tooltip,
} from '@/components/ui';
import { EmptyState, FeatureNotice, StatusBadge } from '@/components/common';
import { cn, copyToClipboard, downloadFile, formatClock, formatDateTime, relativeTime } from '@/lib/utils';
import type { MeetingDetailBundle, Summary } from '@/lib/types';

function listToText(list: Array<string | { text: string }> | undefined): string {
  if (!list) return '';
  return list.map((item) => (typeof item === 'string' ? item : item.text)).join('\n');
}

function textToList(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean);
}

export function SummaryTab({
  bundle,
  onRefresh,
  onNavigate,
}: {
  bundle: MeetingDetailBundle;
  onRefresh: () => void;
  onNavigate?: (tab: string) => void;
}) {
  const { meeting, summary, capabilities, tasks } = bundle;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = React.useState(false);
  const [emailOpen, setEmailOpen] = React.useState(false);
  const [agendaOpen, setAgendaOpen] = React.useState(false);
  const [followUp, setFollowUp] = React.useState<{ subject: string; body: string; provider?: string } | null>(null);
  const [agenda, setAgenda] = React.useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['meeting', meeting._id, 'summary'],
    queryFn: () => api.getSummary(meeting._id),
    initialData: {
      summary: summary,
      status: summary?.status || meeting.ai?.summaryStatus || ('none' as const),
      error: meeting.ai?.summaryError || null,
      provider: summary?.provider || null,
    },
  });

  const current = summaryQuery.data?.summary || summary;
  const status = summaryQuery.data?.status || (current?.status as never) || 'none';

  const generate = useMutation({
    mutationFn: (regenerate: boolean) => api.generateSummary(meeting._id, regenerate),
    onSuccess: (result) => {
      toast.success('Summary queued', result.message);
      void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id] });
      void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id, 'summary'] });
      onRefresh();
    },
    onError: (error) => toast.error('Could not queue summary', error instanceof Error ? error.message : undefined),
  });

  const exportSummary = async (format: 'md' | 'txt' | 'pdf' | 'docx') => {
    try {
      const { blob, filename } = await api.exportSummary(meeting._id, format);
      downloadFile(blob, filename || `${meeting.title}-summary.${format}`);
      toast.success('Summary exported', filename);
    } catch (error) {
      toast.error('Export failed', error instanceof Error ? error.message : undefined);
    }
  };

  const createFollowUp = useMutation({
    mutationFn: () => api.followUpEmail(meeting._id),
    onSuccess: (data) => {
      setFollowUp({ subject: data.subject, body: data.body, provider: data.provider });
      setEmailOpen(true);
    },
    onError: (error) => toast.error('Could not generate follow-up', error instanceof Error ? error.message : undefined),
  });

  const createAgenda = useMutation({
    mutationFn: () => api.agenda(meeting._id),
    onSuccess: (data) => {
      setAgenda(data.agenda);
      setAgendaOpen(true);
    },
    onError: (error) => toast.error('Could not generate agenda', error instanceof Error ? error.message : undefined),
  });

  if (meeting.stats.segmentCount === 0) {
    return (
      <EmptyState
        icon={<Sparkles className="h-5 w-5" />}
        title="Nothing to analyse yet"
        description="A summary is generated from saved transcript segments. Record the meeting first — MeetEase never invents meeting content."
      />
    );
  }

  if (status === 'processing') {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-4 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <RefreshCw className="h-5 w-5 animate-spin" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold">Analysis is running</p>
            <p className="mt-1 max-w-sm text-xs leading-6 text-muted-foreground">
              MeetEase is summarising the saved transcript and extracting action items. This page updates automatically
              when it finishes.
            </p>
          </div>
          <StatusBadge status="processing" />
        </CardContent>
      </Card>
    );
  }

  if (!current) {
    return (
      <EmptyState
        icon={<Wand2 className="h-5 w-5" />}
        title={status === 'failed' ? 'Summary generation failed' : 'No summary generated yet'}
        description={
          status === 'failed'
            ? meeting.ai?.summaryError ||
              summaryQuery.data?.error ||
              'The analysis provider returned an error. You can retry generation.'
            : 'Generate a summary from the saved transcript. Without an LLM key, a deterministic heuristic analyser is used and labelled clearly.'
        }
        action={
          <Button
            onClick={() => generate.mutate(status === 'failed')}
            loading={generate.isPending}
            disabled={!capabilities.canEdit}
          >
            <Wand2 className="h-4 w-4" /> {status === 'failed' ? 'Retry generation' : 'Generate summary'}
          </Button>
        }
      />
    );
  }

  const topTasks = tasks
    .filter((task) => task.status !== 'cancelled')
    .sort((a, b) => {
      const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
      return rank[a.priority] - rank[b.priority];
    })
    .slice(0, 6);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Card>
        <CardHeader className="flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" /> Summary
              <Tooltip
                content={`Generated with ${current.provider}${current.model ? ` · ${current.model}` : ''}`}
              >
                <span className="inline-flex cursor-help text-muted-foreground/50">
                  <Info className="h-3.5 w-3.5" />
                </span>
              </Tooltip>
            </CardTitle>
            {current.generatedAt && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {relativeTime(current.generatedAt)}
                {current.editedAt ? ' · edited' : ''}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {capabilities.canEdit && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => generate.mutate(true)} loading={generate.isPending}>
              <RefreshCw className="h-3.5 w-3.5" /> Regenerate
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost">
                  <Download className="h-3.5 w-3.5" /> Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Summary format</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => exportSummary('md')}>
                  <FileText className="h-4 w-4" /> Markdown (.md)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportSummary('txt')}>
                  <FileText className="h-4 w-4" /> Plain text (.txt)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportSummary('pdf')}>
                  <FileText className="h-4 w-4" /> PDF (.pdf)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportSummary('docx')}>
                  <FileText className="h-4 w-4" /> Word (.docx)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {current.provider === 'heuristic' && (
            <FeatureNotice
              tone="warning"
              icon={<Wand2 className="h-4 w-4" />}
              title="Heuristic analysis — not a language model"
              description={
                <>
                  This summary was produced by a deterministic extractive analyser from the transcript. It selects
                  sentences rather than reasoning about them. Add a free <code className="rounded bg-muted px-1">GEMINI_API_KEY</code>{' '}
                  to <code className="rounded bg-muted px-1">backend/.env</code> and retry for higher-quality analysis.
                  {current.error && (
                    <span className="mt-2 block text-[11px] font-medium text-destructive">
                      Provider error: {current.error}
                    </span>
                  )}
                </>
              }
            />
          )}
          <p className="text-[15px] leading-7 text-foreground/90">{current.executiveSummary}</p>
          {(current.topics.length > 0 || (current.speakers?.length ?? 0) > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
              {current.topics.map((topic) => (
                <Badge key={topic} variant="secondary">
                  {topic}
                </Badge>
              ))}
              {current.speakers?.map((speaker) => (
                <Badge key={speaker} variant="outline">
                  {speaker}
                </Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-primary/20 bg-primary/[0.03]">
        <CardHeader className="flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" /> Ask AI
            </CardTitle>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Ask questions about this transcript. Answers use LangChain.js retrieval-augmented generation and cite
              the transcript moments they come from.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => onNavigate?.('chat')} disabled={!capabilities.canChat}>
            Ask AI <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Target className="h-4 w-4 text-primary" /> Key Discussion Points
          </CardTitle>
        </CardHeader>
        <CardContent>
          {current.discussionPoints.length ? (
            <ol className="space-y-3">
              {current.discussionPoints.map((point, index) => (
                <li key={index} className="flex gap-3">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/10 text-[10px] font-semibold text-accent">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">{point.topic}</p>
                    <p className="mt-0.5 text-[15px] leading-6 text-muted-foreground">{point.details}</p>
                    {typeof point.timestamp === 'number' && (
                      <span className="mt-1 inline-block font-mono text-[10px] text-muted-foreground/70">
                        {formatClock(point.timestamp)}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          ) : current.keyTakeaways.length ? (
            <ul className="space-y-2.5">
              {current.keyTakeaways.map((takeaway, index) => (
                <li key={index} className="flex gap-3 text-sm leading-6">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    {index + 1}
                  </span>
                  <span className="text-foreground/90">{takeaway}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No distinct discussion points were detected.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="h-4 w-4 text-primary" /> Action items
          </CardTitle>
          {onNavigate && (
            <Button size="sm" variant="ghost" onClick={() => onNavigate('tasks')}>
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {topTasks.length ? (
            <ul className="divide-y divide-border/60">
              {topTasks.map((task) => (
                <li key={task._id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span
                    className={cn(
                      'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                      task.status === 'done' ? 'bg-border' : 'bg-primary/60',
                    )}
                  />
                  <div className="min-w-0">
                    <p className={task.status === 'done' ? 'text-[15px] font-medium leading-snug text-muted-foreground line-through' : 'text-[15px] font-semibold leading-snug'}>
                      {task.title}
                    </p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                      <span>{task.assigneeName || 'Unassigned'}</span>
                      {task.deadlineText && <span>Due {task.deadlineText}</span>}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No action items were extracted from this meeting.</p>
          )}
        </CardContent>
      </Card>

      <div className="divide-y divide-border/50 rounded-2xl border border-border/60 bg-surface/30">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-muted-foreground" /> Decisions
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="px-4 pb-4">
            {current.decisions.length ? (
              <ul className="space-y-2">
                {current.decisions.map((decision, index) => (
                  <li key={index} className="flex gap-2 text-[15px] leading-6 text-muted-foreground">
                    <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary/60" />
                    <span>
                      {decision.text}
                      {typeof decision.timestamp === 'number' && (
                        <span className="ml-1 font-mono text-[10px] text-muted-foreground/70">
                          {formatClock(decision.timestamp)}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No explicit decisions detected.</p>
            )}
          </div>
        </details>

        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="flex items-center gap-2">
              <HelpCircle className="h-4 w-4 text-muted-foreground" /> Open questions
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="px-4 pb-4">
            {current.unresolvedQuestions.length ? (
              <ul className="space-y-2">
                {current.unresolvedQuestions.map((question, index) => (
                  <li key={index} className="flex gap-2 text-xs leading-5 text-muted-foreground">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" />
                    <span>{question}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No unresolved questions detected.</p>
            )}
          </div>
        </details>
      </div>

      <details className="group rounded-2xl border border-border bg-surface/40">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
          More detail — overview, blockers, quotes and follow-ups
          <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-4 border-t border-border/60 p-4">
          {current.overview && current.overview !== current.executiveSummary && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Overview</p>
              <p className="text-xs leading-6 text-muted-foreground">{current.overview}</p>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <AlertTriangle className="h-3.5 w-3.5" /> Problems &amp; blockers
              </p>
              {current.problems.length ? (
                <ul className="space-y-2">
                  {current.problems.map((problem, index) => (
                    <li key={index} className="flex gap-2 text-xs leading-5">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-destructive" />
                      <span>{problem}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No blockers were detected.</p>
              )}
            </div>

            <div>
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <ClipboardCheck className="h-3.5 w-3.5" /> Follow-up recommendations
              </p>
              {current.followUpRecommendations.length ? (
                <ul className="space-y-2">
                  {current.followUpRecommendations.map((item, index) => (
                    <li key={index} className="flex gap-2 text-xs leading-5">
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No follow-up recommendations detected.</p>
              )}
            </div>
          </div>

          {current.quotes.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <MessageSquareQuote className="h-3.5 w-3.5" /> Notable quotes
              </p>
              <div className="space-y-3">
                {current.quotes.map((quote, index) => (
                  <blockquote key={index} className="border-l-2 border-accent/40 pl-3 text-xs leading-6 text-muted-foreground">
                    “{quote.text}”
                    <footer className="mt-0.5 text-[10px] text-muted-foreground/80">
                      {quote.speaker || 'Speaker'}
                      {typeof quote.timestamp === 'number' && ` · ${formatClock(quote.timestamp)}`}
                    </footer>
                  </blockquote>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => createFollowUp.mutate()} loading={createFollowUp.isPending}>
              <Mail className="h-3.5 w-3.5" /> Draft follow-up email
            </Button>
            <Button size="sm" variant="outline" onClick={() => createAgenda.mutate()} loading={createAgenda.isPending}>
              <CalendarPlus className="h-3.5 w-3.5" /> Suggest next agenda
            </Button>
          </div>

          <div className="space-y-2 border-t border-border/60 pt-3 text-[11px]">
            {current.generatedAt && (
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Generated</span>
                <span>{formatDateTime(current.generatedAt)}</span>
              </div>
            )}
          </div>
        </div>
      </details>

      <div className="flex flex-col items-start justify-between gap-2 rounded-2xl border border-border bg-surface/40 px-4 py-3 sm:flex-row sm:items-center">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Terminal className="h-3.5 w-3.5" /> Full transcript with speakers and timestamps
        </p>
        {onNavigate && (
          <Button size="sm" variant="outline" onClick={() => onNavigate('transcript')}>
            Open transcript <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {!capabilities.canEdit && (
        <FeatureNotice
          tone="info"
          title="Read-only summary"
          description="You can export and read this analysis, but only the owner or an editor can edit or regenerate it."
        />
      )}

      {editing && current && (
        <SummaryEditor
          open={editing}
          onOpenChange={setEditing}
          summary={current}
          onSaved={() => {
            void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id] });
            void queryClient.invalidateQueries({ queryKey: ['meeting', meeting._id, 'summary'] });
            onRefresh();
          }}
        />
      )}

      <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-primary" /> Follow-up email draft
            </DialogTitle>
            <DialogDescription>
              Generated from this meeting&apos;s saved summary and action items. Review and edit before sending.
              {followUp?.provider === 'heuristic' && ' Produced by the heuristic analyser — verify the details.'}
            </DialogDescription>
          </DialogHeader>
          {followUp && (
            <div className="space-y-3">
              <div className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Subject</p>
                <p className="rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-xs">{followUp.subject}</p>
              </div>
              <div className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Body</p>
                <textarea
                  readOnly
                  value={followUp.body}
                  className="min-h-64 w-full rounded-lg border border-input bg-surface/40 p-3 font-mono text-[11px] leading-6"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (followUp) {
                  void copyToClipboard(`${followUp.subject}\n\n${followUp.body}`).then(() =>
                    toast.success('Copied to clipboard'),
                  );
                }
              }}
            >
              <Copy className="h-4 w-4" /> Copy
            </Button>
            <Button variant="ghost" onClick={() => setEmailOpen(false)}>
              <X className="h-4 w-4" /> Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={agendaOpen} onOpenChange={setAgendaOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarPlus className="h-4 w-4 text-primary" /> Suggested next agenda
            </DialogTitle>
            <DialogDescription>Derived from open questions, blockers and action items in this meeting.</DialogDescription>
          </DialogHeader>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border/60 bg-surface/40 p-3 text-xs leading-6 text-foreground/85">
            {agenda}
          </pre>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => agenda && void copyToClipboard(agenda).then(() => toast.success('Copied to clipboard'))}
            >
              <Copy className="h-4 w-4" /> Copy
            </Button>
            <Button variant="ghost" onClick={() => setAgendaOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SummaryEditor({
  open,
  onOpenChange,
  summary,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summary: Summary;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [executiveSummary, setExecutiveSummary] = React.useState(summary.executiveSummary);
  const [overview, setOverview] = React.useState(summary.overview);
  const [decisions, setDecisions] = React.useState(listToText(summary.decisions));
  const [questions, setQuestions] = React.useState(summary.unresolvedQuestions.join('\n'));
  const [takeaways, setTakeaways] = React.useState(summary.keyTakeaways.join('\n'));
  const [problems, setProblems] = React.useState(summary.problems.join('\n'));

  const save = useMutation({
    mutationFn: () =>
      api.updateSummary(summary.meetingId, {
        executiveSummary: executiveSummary.trim(),
        overview: overview.trim(),
        decisions: textToList(decisions).map((text) => ({ text })),
        unresolvedQuestions: textToList(questions),
        keyTakeaways: textToList(takeaways),
        problems: textToList(problems),
      } as Partial<Summary>),
    onSuccess: () => {
      toast.success('Summary updated');
      onOpenChange(false);
      onSaved();
    },
    onError: (error) => toast.error('Could not save summary', error instanceof Error ? error.message : undefined),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit summary</DialogTitle>
          <DialogDescription>
            Manual edits are stored against this version. Regenerating later will replace them.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Executive summary
            </p>
            <Textarea value={executiveSummary} onChange={(event) => setExecutiveSummary(event.target.value)} rows={4} />
          </div>
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Overview</p>
            <Textarea value={overview} onChange={(event) => setOverview(event.target.value)} rows={3} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Decisions (one per line)
              </p>
              <Textarea value={decisions} onChange={(event) => setDecisions(event.target.value)} rows={4} />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Open questions (one per line)
              </p>
              <Textarea value={questions} onChange={(event) => setQuestions(event.target.value)} rows={4} />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Key takeaways (one per line)
              </p>
              <Textarea value={takeaways} onChange={(event) => setTakeaways(event.target.value)} rows={4} />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Problems / blockers (one per line)
              </p>
              <Textarea value={problems} onChange={(event) => setProblems(event.target.value)} rows={4} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => save.mutate()}
            loading={save.isPending}
            disabled={!executiveSummary.trim()}
          >
            <Save className="h-4 w-4" /> Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
