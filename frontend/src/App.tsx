import * as React from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/store/auth';
import { Logo } from '@/components/brand/logo';
import { Spinner } from '@/components/ui';
import { AppShell } from '@/components/layout/app-shell';
import { LandingPage } from '@/pages/landing';
import { LoginPage } from '@/pages/auth/login';
import { RegisterPage } from '@/pages/auth/register';
import { ForgotPasswordPage, ResetPasswordPage } from '@/pages/auth/password';
import { DashboardPage } from '@/pages/dashboard';
import { LiveRecordingPage } from '@/pages/live-recording';
import { LibraryPage } from '@/pages/library';
import { MeetingDetailPage } from '@/pages/meeting/meeting-detail';
import { TasksPage } from '@/pages/tasks';
import { AskPage } from '@/pages/ask';
import { NotificationsPage } from '@/pages/notifications';
import { SettingsPage } from '@/pages/settings';
import { InvitePage } from '@/pages/invite';
import { PublicSummaryPage } from '@/pages/public-summary';
import { NotFoundPage } from '@/pages/not-found';

function FullPageLoader({ label = 'Loading your workspace…' }: { label?: string }) {
  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center gap-4 bg-background">
      <Logo />
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner className="h-4 w-4" /> {label}
      </div>
    </div>
  );
}

/** Blocks the authenticated area until the refresh-token bootstrap resolves. */
function RequireAuth() {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();

  if (status === 'loading') return <FullPageLoader />;
  if (status === 'anonymous') {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}

/** Keeps signed-in users away from login/register/password screens. */
function PublicOnly() {
  const status = useAuthStore((state) => state.status);
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'authenticated') return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

export function App() {
  const bootstrap = useAuthStore((state) => state.bootstrap);

  React.useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />

      <Route element={<PublicOnly />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Route>

      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/summary/:token" element={<PublicSummaryPage />} />

      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/record" element={<LiveRecordingPage />} />
          <Route path="/meetings/:meetingId" element={<MeetingDetailPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/ask" element={<AskPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
