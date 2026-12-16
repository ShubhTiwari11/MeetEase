import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock3,
  LogIn,
  Mail,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { useToast } from '@/components/ui/toast';
import { Logo } from '@/components/brand/logo';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@/components/ui';
import { StatusBadge } from '@/components/common';
import { formatDate } from '@/lib/utils';

function StandaloneShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-dvh overflow-hidden bg-background">
      <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
      <div className="relative mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 py-8 sm:px-8">
        <div className="flex items-center justify-between">
          <Link to="/">
            <Logo />
          </Link>
          <Link to="/" className="text-xs text-muted-foreground hover:text-foreground">
            What is MeetEase?
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center py-10">{children}</div>
        <p className="text-center text-[11px] text-muted-foreground">
          Meeting access on MeetEase is explicit. Invitation links expire and can be revoked by the host.
        </p>
      </div>
    </div>
  );
}

function ErrorCard({ message }: { message: string }) {
  return (
    <Card className="w-full max-w-md">
      <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-warning/10 text-warning">
          <AlertTriangle className="h-5 w-5" />
        </span>
        <div>
          <p className="font-display text-lg font-semibold">This invitation cannot be used</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{message}</p>
        </div>
        <Button variant="outline" asChild>
          <Link to="/dashboard">
            <ArrowLeft className="h-4 w-4" /> Go to dashboard
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const status = useAuthStore((state) => state.status);
  const logout = useAuthStore((state) => state.logout);
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();

  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api.invitationPreview(token!),
    enabled: status === 'authenticated' && Boolean(token),
    retry: false,
    staleTime: 0,
  });

  const accept = useMutation({
    mutationFn: () => api.acceptInvitation(token!),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['meetings'] });
      void queryClient.invalidateQueries({ queryKey: ['meeting', result.meetingId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(
        result.alreadyAccepted ? 'You already have access' : 'Invitation accepted',
        result.permission ? `Your permission level is ${result.permission}.` : undefined,
      );
      navigate(`/meetings/${result.meetingId}`, { replace: true });
    },
    onError: (error) =>
      toast.error('Could not accept invitation', error instanceof Error ? error.message : undefined),
  });

  if (!token) return <ErrorCard message="The invitation link is missing its token." />;

  if (status === 'loading') {
    return (
      <StandaloneShell>
        <Card className="w-full max-w-md">
          <CardContent className="space-y-3 py-8">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </StandaloneShell>
    );
  }

  if (status === 'anonymous') {
    return (
      <StandaloneShell>
        <Card className="w-full max-w-md">
          <CardHeader className="items-center text-center">
            <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Mail className="h-5 w-5" />
            </span>
            <CardTitle>You have a meeting invitation</CardTitle>
            <p className="text-xs leading-5 text-muted-foreground">
              Sign in or create an account with the email address that received this invitation to view the meeting.
            </p>
          </CardHeader>
          <CardContent className="space-y-2">
            <Button className="w-full" asChild>
              <Link to={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}>
                <LogIn className="h-4 w-4" /> Sign in to accept
              </Link>
            </Button>
            <Button className="w-full" variant="outline" asChild>
              <Link to={`/register?next=${encodeURIComponent(`/invite/${token}`)}`}>
                <UserPlus className="h-4 w-4" /> Create an account
              </Link>
            </Button>
            <p className="pt-1 text-center text-[10px] text-muted-foreground">
              The invitation is tied to the recipient email address. A different account cannot accept it.
            </p>
          </CardContent>
        </Card>
      </StandaloneShell>
    );
  }

  if (preview.isLoading) {
    return (
      <StandaloneShell>
        <Card className="w-full max-w-md">
          <CardContent className="space-y-3 py-8">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </StandaloneShell>
    );
  }

  if (preview.isError || !preview.data) {
    return (
      <StandaloneShell>
        <ErrorCard
          message={
            preview.error instanceof Error
              ? preview.error.message
              : 'The invitation could not be loaded. It may have expired or been revoked.'
          }
        />
      </StandaloneShell>
    );
  }

  const data = preview.data;
  const host = data.meeting.host;

  return (
    <StandaloneShell>
      <Card className="w-full max-w-md">
        <CardHeader className="border-b border-border/60">
          <div className="flex items-center justify-between gap-2">
            <Badge variant="outline" className="gap-1">
              <ShieldCheck className="h-3 w-3" /> Invitation
            </Badge>
            <StatusBadge status={data.meeting.status} />
          </div>
          <CardTitle className="mt-2 text-xl">{data.meeting.title}</CardTitle>
          {data.meeting.description && (
            <p className="line-clamp-3 text-xs leading-5 text-muted-foreground">{data.meeting.description}</p>
          )}
        </CardHeader>
        <CardContent className="space-y-4 pt-4">
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Users className="h-3.5 w-3.5" /> Host
              </span>
              <span className="flex items-center gap-2 font-medium">
                <Avatar name={host?.name || 'Host'} src={host?.avatar} size="xs" />
                {host?.name || 'Meeting host'}
              </span>
            </div>
            {data.meeting.startedAt && (
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Clock3 className="h-3.5 w-3.5" /> Meeting date
                </span>
                <span>{formatDate(data.meeting.startedAt, { dateStyle: 'medium' })}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5" /> Permission
              </span>
              <Badge variant={data.permission === 'editor' ? 'default' : 'secondary'} className="capitalize">
                {data.permission}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <CalendarClock className="h-3.5 w-3.5" /> Expires
              </span>
              <span>{formatDate(data.expiresAt, { dateStyle: 'medium', timeStyle: 'short' })}</span>
            </div>
          </div>

          {data.alreadyParticipant ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 rounded-lg border border-success/25 bg-success/[0.06] px-3 py-2 text-[11px] text-success">
                <CheckCircle2 className="h-3.5 w-3.5" /> You already have access to this meeting.
              </div>
              <Button className="w-full" onClick={() => navigate(`/meetings/${data.meeting.id}`)}>
                Open meeting <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          ) : data.canAccept ? (
            <div className="space-y-2">
              <Button className="w-full" loading={accept.isPending} onClick={() => accept.mutate()}>
                <CheckCircle2 className="h-4 w-4" /> Accept invitation
              </Button>
              <p className="text-center text-[10px] text-muted-foreground">
                Accepting adds you as a {data.permission}. You can be removed by the host at any time.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="rounded-lg border border-warning/30 bg-warning/[0.06] px-3 py-2 text-[11px] leading-5 text-warning">
                {data.reason || 'This invitation is tied to a different email address.'}
              </div>
              {data.emailRestricted && (
                <p className="text-[10px] leading-4 text-muted-foreground">
                  You are signed in as a different account. Sign out and sign in with the invited email address, or ask
                  the host to send a new invitation.
                </p>
              )}
              <Button
                variant="outline"
                className="w-full"
                onClick={async () => {
                  await logout();
                  navigate(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
                }}
              >
                Sign in with a different account
              </Button>
            </div>
          )}

          <div className="flex items-center justify-center gap-1.5 border-t border-border/60 pt-3 text-[10px] text-muted-foreground">
            <ShieldCheck className="h-3 w-3" /> Only invited participants can read this meeting&apos;s transcript.
          </div>
        </CardContent>
      </Card>
    </StandaloneShell>
  );
}
