import { Link } from 'react-router-dom';
import { ArrowLeft, Compass, LayoutDashboard, Search } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui';
import { useAuthStore } from '@/store/auth';

export function NotFoundPage() {
  const status = useAuthStore((state) => state.status);
  const authenticated = status === 'authenticated';

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background px-5 py-10 text-center">
      <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-40" />
      <div className="relative">
        <Link to={authenticated ? '/dashboard' : '/'} className="inline-flex">
          <Logo />
        </Link>
        <p className="mt-10 font-display text-[88px] font-semibold leading-none tracking-tighter text-gradient sm:text-[120px]">
          404
        </p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight">This page slipped through the notes</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
          The page you are looking for does not exist, was moved, or you may not have access to it. Try the dashboard or
          search your meeting library instead.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Button asChild>
            <Link to={authenticated ? '/dashboard' : '/'}>
              {authenticated ? <LayoutDashboard className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}
              {authenticated ? 'Go to dashboard' : 'Back home'}
            </Link>
          </Button>
          {authenticated && (
            <>
              <Button variant="outline" asChild>
                <Link to="/library">
                  <Compass className="h-4 w-4" /> Meeting library
                </Link>
              </Button>
              <Button variant="ghost" asChild>
                <Link to="/ask">
                  <Search className="h-4 w-4" /> Search meetings
                </Link>
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
