import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'relative inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary via-primary to-accent shadow-[0_8px_24px_-10px_hsl(var(--primary)/0.9)]',
        className,
      )}
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
        <path
          d="M4 13.5v-3M8 16V8M12 19V5M16 16V8M20 13.5v-3"
          stroke="white"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export function Logo({
  className,
  hideText,
  compact,
}: {
  className?: string;
  hideText?: boolean;
  compact?: boolean;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark className={compact ? 'h-8 w-8' : undefined} />
      {!hideText && (
        <span className="font-display text-[17px] font-semibold tracking-tight">MeetEase</span>
      )}
    </span>
  );
}
