import * as React from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  Gauge,
  Lightbulb,
  ListChecks,
  MessageSquareQuote,
  RefreshCw,
  Sparkles,
  ThumbsUp,
  Users,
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
  Progress,
  Skeleton,
} from '@/components/ui';
import { EmptyState, FeatureNotice, ProviderBadge, SectionTitle } from '@/components/common';
import { formatDuration, formatMinutes } from '@/lib/utils';
import type { MeetingDetailBundle } from '@/lib/types';

function scoreTone(score: number) {
  if (score >= 75) return 'text-success';
  if (score >= 50) return 'text-warning';
  return 'text-destructive';
}

export function InsightsTab({ bundle }: { bundle: MeetingDetailBundle }) {
  const { meeting, capabilities } = bundle;
  const toast = useToast();

  const insights = useQuery({
    queryKey: ['meeting', meeting._id, 'insights'],
    queryFn: () => api.insights(meeting._id),
    enabled: meeting.stats.segmentCount > 0,
    staleTime: 5 * 60_000,
    retry: 0,
  });

  const analytics = useQuery({
    queryKey: ['meeting', meeting._id, 'analytics'],
    queryFn: () => api.meetingAnalytics(meeting._id),
    enabled: meeting.stats.segmentCount > 0,
    staleTime: 60_000,
  });

  const followUp = useMutation({
    mutationFn: () => api.followUpEmail(meeting._id),
    onSuccess: () => toast.success('Follow-up generated', 'Open the Summary tab to review the draft email.'),
    onError: (error) => toast.error('Could not generate follow-up', error instanceof Error ? error.message : undefined),
  });

  if (meeting.stats.segmentCount === 0) {
    return (
      <EmptyState
        icon={<BarChart3 className="h-5 w-5" />}
        title="Insights require transcript data"
        description="Participation, talk balance and topical insights are computed from saved transcript segments. Record the meeting first."
      />
    );
  }

  const data = insights.data;
  const meta = analytics.data;

  return (
    <div className="space-y-4">
      {insights.isLoading && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      )}

      {insights.isError && (
        <FeatureNotice
          tone="destructive"
          title="Could not generate insights"
          description={insights.error instanceof Error ? insights.error.message : 'The insights provider returned an error.'}
          action={
            <Button size="sm" variant="outline" onClick={() => insights.refetch()} loading={insights.isFetching}>
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </Button>
          }
        />
      )}

      {data && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex-row items-start justify-between space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary" /> Meeting insights
                  </CardTitle>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <ProviderBadge provider={data.provider} />
                    {data.estimated && <Badge variant="warning">estimated</Badge>}
                  </div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => insights.refetch()} loading={insights.isFetching}>
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="rounded-xl border border-border/60 bg-surface/40 p-3 text-xs leading-6 text-muted-foreground">
                  {data.note}
                </p>
                <div>
                  <SectionTitle icon={<Lightbulb className="h-3.5 w-3.5" />}>Topics</SectionTitle>
                  <div className="flex flex-wrap gap-1.5">
                    {data.insights.topics.length ? (
                      data.insights.topics.map((topic) => (
                        <Badge key={topic} variant="secondary">
                          {topic}
                        </Badge>
                      ))
                    ) : (
                      <p className="text-xs text-muted-foreground">No topics detected.</p>
                    )}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <SectionTitle icon={<ThumbsUp className="h-3.5 w-3.5" />}>Decisions</SectionTitle>
                    <ul className="space-y-1.5">
                      {data.insights.decisions.length ? (
                        data.insights.decisions.map((item, index) => (
                          <li key={index} className="flex gap-1.5 text-[11px] leading-5 text-muted-foreground">
                            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-success" /> {item}
                          </li>
                        ))
                      ) : (
                        <p className="text-xs text-muted-foreground">None detected.</p>
                      )}
                    </ul>
                  </div>
                  <div>
                    <SectionTitle icon={<AlertTriangle className="h-3.5 w-3.5" />}>Risks & blockers</SectionTitle>
                    <ul className="space-y-1.5">
                      {[...data.insights.risks, ...data.insights.blockers].length ? (
                        [...data.insights.risks, ...data.insights.blockers].map((item, index) => (
                          <li key={index} className="flex gap-1.5 text-[11px] leading-5 text-muted-foreground">
                            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-destructive" /> {item}
                          </li>
                        ))
                      ) : (
                        <p className="text-xs text-muted-foreground">None detected.</p>
                      )}
                    </ul>
                  </div>
                  <div>
                    <SectionTitle icon={<MessageSquareQuote className="h-3.5 w-3.5" />}>Open questions</SectionTitle>
                    <ul className="space-y-1.5">
                      {data.insights.openQuestions.length ? (
                        data.insights.openQuestions.map((item, index) => (
                          <li key={index} className="flex gap-1.5 text-[11px] leading-5 text-muted-foreground">
                            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-warning" /> {item}
                          </li>
                        ))
                      ) : (
                        <p className="text-xs text-muted-foreground">None detected.</p>
                      )}
                    </ul>
                  </div>
                  <div>
                    <SectionTitle icon={<ListChecks className="h-3.5 w-3.5" />}>Recommendations</SectionTitle>
                    <ul className="space-y-1.5">
                      {data.insights.recommendations.length ? (
                        data.insights.recommendations.map((item, index) => (
                          <li key={index} className="flex gap-1.5 text-[11px] leading-5 text-muted-foreground">
                            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary" /> {item}
                          </li>
                        ))
                      ) : (
                        <p className="text-xs text-muted-foreground">None detected.</p>
                      )}
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Gauge className="h-4 w-4 text-accent" /> Effectiveness
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {(
                    [
                      { name: 'Clarity', metric: data.insights.effectiveness.clarity },
                      { name: 'Actionability', metric: data.insights.effectiveness.actionability },
                      { name: 'Participation', metric: data.insights.effectiveness.participation },
                    ] as const
                  ).map(({ name, metric }) => (
                    <div key={name}>
                      <div className="mb-1 flex items-center justify-between text-[11px]">
                        <span className="text-muted-foreground">
                          {name} · {metric.label}
                        </span>
                        <span className={metric.score === null ? 'text-muted-foreground' : scoreTone(metric.score)}>
                          {metric.score === null ? '—' : `${metric.score}/100`}
                        </span>
                      </div>
                      <Progress
                        value={metric.score ?? 0}
                        indicatorClassName={
                          metric.score === null
                            ? 'bg-muted-foreground/40'
                            : metric.score >= 75
                              ? 'bg-success'
                              : metric.score >= 50
                                ? 'bg-warning'
                                : 'bg-destructive'
                        }
                      />
                      <p className="mt-1 text-[10px] leading-4 text-muted-foreground/80">{metric.note}</p>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Button
                variant="outline"
                className="w-full"
                onClick={() => followUp.mutate()}
                loading={followUp.isPending}
                disabled={!capabilities.canEdit}
              >
                <Wand2 className="h-4 w-4" /> Draft follow-up email
              </Button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-primary" /> Talk balance
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(meta?.participation.length
                  ? meta.participation
                  : bundle.stats.speakers.map((speaker) => ({
                      displayName: speaker.displayName,
                      share: speaker.share,
                      color: speaker.color,
                      speakingMs: speaker.speakingMs,
                    }))
                ).map((speaker) => (
                  <div key={speaker.displayName}>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: speaker.color }} />
                        {speaker.displayName}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {speaker.share}% · {formatDuration(speaker.speakingMs)}
                      </span>
                    </div>
                    <Progress value={speaker.share} indicatorStyle={{ backgroundColor: speaker.color }} />
                  </div>
                ))}
                {!meta?.participation.length && !bundle.stats.speakers.length && (
                  <p className="text-xs text-muted-foreground">No participation data.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-accent" /> Activity by minute
                </CardTitle>
              </CardHeader>
              <CardContent>
                {meta?.timeline.length ? (
                  <div className="h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={meta.timeline} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                        <XAxis
                          dataKey="label"
                          tickLine={false}
                          axisLine={false}
                          tick={{ fontSize: 9, fill: 'hsl(var(--muted-foreground))' }}
                          interval="preserveStartEnd"
                        />
                        <YAxis
                          allowDecimals={false}
                          tickLine={false}
                          axisLine={false}
                          tick={{ fontSize: 9, fill: 'hsl(var(--muted-foreground))' }}
                        />
                        <ChartTooltip
                          contentStyle={{
                            background: 'hsl(var(--popover))',
                            border: '1px solid hsl(var(--border))',
                            borderRadius: 10,
                            fontSize: 11,
                            color: 'hsl(var(--popover-foreground))',
                          }}
                        />
                        <Bar dataKey="words" radius={[3, 3, 0, 0]}>
                          {meta.timeline.map((entry, index) => (
                            <Cell key={index} fill={index % 2 ? 'hsl(var(--accent))' : 'hsl(var(--primary))'} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="py-8 text-center text-xs text-muted-foreground">No timeline data available.</p>
                )}
              </CardContent>
            </Card>
          </div>

          {meta && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="surface p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Words</p>
                <p className="mt-1 font-display text-lg font-semibold">{meta.totals.words}</p>
              </div>
              <div className="surface p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Speakers</p>
                <p className="mt-1 font-display text-lg font-semibold">{meta.totals.speakers}</p>
              </div>
              <div className="surface p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Speaking time</p>
                <p className="mt-1 font-display text-lg font-semibold">{formatMinutes(meta.totals.speakingMs)}</p>
              </div>
              <div className="surface p-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Coverage</p>
                <p className="mt-1 font-display text-lg font-semibold">
                  {meta.totals.transcriptionCoverage !== null ? `${meta.totals.transcriptionCoverage}%` : '—'}
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
