import { Link } from 'react-router-dom';
import { AudioLines, CheckCircle2, Lock, Sparkles, Zap } from 'lucide-react';
import { Logo } from '@/components/brand/logo';

const points = [
  {
    icon: AudioLines,
    title: 'Live transcription you can trust',
    text: 'Microphone and system audio are streamed to a real speech engine — with speaker labels when configured.',
  },
  {
    icon: Sparkles,
    title: 'Decisions, not just notes',
    text: 'Summaries separate decisions, blockers, open questions and action items so follow-through is obvious.',
  },
  {
    icon: Lock,
    title: 'Private by default',
    text: 'Access tokens stay in memory, refresh tokens rotate, and meeting access is explicit. No public links unless you create them.',
  },
];

export function AuthLayout({
  children,
  title,
  subtitle,
}: {
  children: React.ReactNode;
  title: string;
  subtitle: React.ReactNode;
}) {
  return (
    <div className="relative min-h-dvh overflow-hidden bg-background">
      <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
      <div className="relative mx-auto grid min-h-dvh w-full max-w-6xl lg:grid-cols-[1.05fr_0.95fr]">
        <div className="hidden flex-col justify-between border-r border-border/60 p-10 lg:flex">
          <Link to="/">
            <Logo />
          </Link>

          <div className="max-w-md">
            <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
              <Zap className="h-3 w-3" /> Meetings that remember
            </p>
            <h2 className="balance font-display text-4xl font-semibold leading-[1.15] tracking-tight">
              Walk into every follow-up with the full story.
            </h2>
            <p className="mt-3 text-sm leading-7 text-muted-foreground">
              MeetEase records, transcribes and analyses your meetings in real time — then turns the conversation into
              decisions and action items you can actually act on.
            </p>

            <div className="mt-8 space-y-4">
              {points.map((point) => (
                <div key={point.title} className="flex gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-primary">
                    <point.icon className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-medium">{point.title}</p>
                    <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{point.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-success" /> Real transcript storage
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-success" /> Data you control
            </span>
          </div>
        </div>

        <div className="flex items-center justify-center px-5 py-10 sm:px-10">
          <div className="w-full max-w-sm">
            <div className="mb-8 lg:hidden">
              <Link to="/">
                <Logo />
              </Link>
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">{title}</h1>
            <div className="mt-1.5 text-sm text-muted-foreground">{subtitle}</div>
            <div className="mt-7">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
