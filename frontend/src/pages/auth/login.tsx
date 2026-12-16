import * as React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2, LogIn } from 'lucide-react';
import { AuthLayout } from './auth-layout';
import { Button, Field, Input } from '@/components/ui';
import { useAuthStore } from '@/store/auth';

export function LoginPage() {
  const login = useAuthStore((state) => state.login);
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const next =
    (location.state as { from?: string } | null)?.from ||
    new URLSearchParams(location.search).get('next') ||
    '/dashboard';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      await login(email.trim(), password);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title="Welcome back" subtitle={<>New to MeetEase? <Link className="font-medium text-primary hover:underline" to="/register">Create an account</Link></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        <Field label="Email" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoFocus
          />
        </Field>

        <Field
          label="Password"
          htmlFor="password"
          hint={
            <Link to="/forgot-password" className="text-primary hover:underline">
              Forgot your password?
            </Link>
          }
        >
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </Field>

        <Button type="submit" className="w-full" size="lg" loading={loading}>
          {!loading && <LogIn className="h-4 w-4" />}
          Sign in
        </Button>

        <p className="text-center text-[11px] leading-5 text-muted-foreground">
          Sessions use a short-lived access token and a rotating refresh cookie.
        </p>
      </form>

      <div className="mt-6 rounded-xl border border-border/70 bg-surface/50 p-3">
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Loader2 className="h-3 w-3" /> Seeded demo accounts
        </p>
        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
          After running <code className="rounded bg-muted px-1 py-0.5 text-[10px]">npm run seed -w backend</code>, sign in as{' '}
          <code className="rounded bg-muted px-1 py-0.5 text-[10px]">demo@meetease.ai</code> with{' '}
          <code className="rounded bg-muted px-1 py-0.5 text-[10px]">DemoPass123!</code>.
        </p>
      </div>
    </AuthLayout>
  );
}
