import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AudioLines,
  BellRing,
  Bot,
  CalendarClock,
  Check,
  Database,
  HardDrive,
  KeyRound,
  Laptop,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Palette,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  User as UserIcon,
  Wand2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/components/ui/toast';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Select,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { FeatureNotice, PageHeader } from '@/components/common';
import { useAuthStore } from '@/store/auth';
import { useThemeStore } from '@/store/theme';
import { cn, formatDate, relativeTime } from '@/lib/utils';
import type { ThemePreference, User } from '@/lib/types';

const TABS = [
  { value: 'profile', label: 'Profile', icon: UserIcon },
  { value: 'preferences', label: 'Preferences', icon: Palette },
  { value: 'security', label: 'Security', icon: ShieldCheck },
  { value: 'workspace', label: 'Workspace & configuration', icon: Database },
];

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = React.useState(() => searchParams.get('tab') || 'profile');

  const changeTab = (value: string) => {
    setTab(value);
    const next = new URLSearchParams(searchParams);
    if (value === 'profile') next.delete('tab');
    else next.set('tab', value);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        description="Manage your profile, preferences, security and the configuration states of this workspace."
      />
      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList>
          {TABS.map((item) => (
            <TabsTrigger key={item.value} value={item.value}>
              <item.icon className="h-3.5 w-3.5" />
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="mt-4">
          <TabsContent value="profile">
            <ProfileTab />
          </TabsContent>
          <TabsContent value="preferences">
            <PreferencesTab />
          </TabsContent>
          <TabsContent value="security">
            <SecurityTab />
          </TabsContent>
          <TabsContent value="workspace">
            <WorkspaceTab />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}

function ProfileTab() {
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const toast = useToast();
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const [name, setName] = React.useState(user?.name || '');
  const [email, setEmail] = React.useState(user?.email || '');
  const [avatar, setAvatar] = React.useState<string | undefined>(user?.avatar);

  const save = useMutation({
    mutationFn: () => api.updateMe({ name: name.trim(), email: email.trim(), avatar }),
    onSuccess: (updated) => {
      setUser(updated);
      toast.success('Profile updated');
    },
    onError: (error) => toast.error('Could not update profile', error instanceof Error ? error.message : undefined),
  });

  const pickAvatar = (file: File) => {
    if (file.size > 600_000) {
      toast.error('Image too large', 'Choose an image under 600 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setAvatar(String(reader.result));
    reader.readAsDataURL(file);
  };

  if (!user) return null;

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Card>
        <CardHeader>
          <CardTitle>Your profile</CardTitle>
          <p className="text-xs text-muted-foreground">This name appears on meeting access lists and notifications.</p>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim()) return;
              save.mutate();
            }}
          >
            <div className="flex items-center gap-4">
              <Avatar name={name || user.name} src={avatar} size="lg" />
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  Change photo
                </Button>
                {avatar && (
                  <Button type="button" variant="ghost" size="sm" className="ml-1" onClick={() => setAvatar(undefined)}>
                    Remove
                  </Button>
                )}
                <p className="mt-1.5 text-[10px] text-muted-foreground">PNG or JPG, up to 600 KB. Stored with your user record.</p>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) pickAvatar(file);
                    event.target.value = '';
                  }}
                />
              </div>
            </div>
            <Field label="Full name" htmlFor="profile-name">
              <Input id="profile-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            </Field>
            <Field label="Email" htmlFor="profile-email" hint="Changing your email changes how you sign in.">
              <Input
                id="profile-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <div className="flex items-center gap-2">
              <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
                <Save className="h-4 w-4" /> Save profile
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setName(user.name);
                  setEmail(user.email);
                  setAvatar(user.avatar);
                }}
              >
                Reset
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Role</span>
              <Badge variant="outline">{user.role}</Badge>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Member since</span>
              <span>{formatDate(user.createdAt)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">User ID</span>
              <span className="font-mono text-[10px]">{user.id}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Theme preference</span>
              <span className="capitalize">{user.preferences.theme}</span>
            </div>
          </CardContent>
        </Card>
        <FeatureNotice
          tone="info"
          icon={<ShieldCheck className="h-4 w-4" />}
          title="Your data is yours"
          description="Meetings, transcripts, summaries and tasks are scoped to your account and the participants you invite. Nothing is shared publicly unless you create an expiring invitation."
        />
      </div>
    </div>
  );
}

function PreferencesTab() {
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = React.useState(user?.preferences);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (user) setForm(user.preferences);
  }, [user]);

  if (!user || !form) return null;

  const update = async (patch: Partial<User['preferences']>) => {
    const next = { ...form, ...patch };
    setForm(next);
    setSaving(true);
    try {
      const updated = await api.updatePreferences(patch);
      setUser(updated);
      void queryClient.invalidateQueries({ queryKey: ['health'] });
      toast.success('Preference saved');
    } catch (error) {
      setForm(user.preferences);
      toast.error('Could not save preference', error instanceof Error ? error.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const themeOptions: Array<{ value: ThemePreference; label: string; icon: React.ReactNode }> = [
    { value: 'light', label: 'Light', icon: <Sun className="h-3.5 w-3.5" /> },
    { value: 'dark', label: 'Dark', icon: <Moon className="h-3.5 w-3.5" /> },
    { value: 'system', label: 'System', icon: <Monitor className="h-3.5 w-3.5" /> },
  ];

  const toggles = [
    {
      key: 'autoSummarize' as const,
      title: 'Auto-summarise meetings',
      description: 'Queue analysis automatically when a recording stops and transcript segments exist.',
      icon: <Wand2 className="h-4 w-4" />,
    },
    {
      key: 'autoTranscribe' as const,
      title: 'Auto-start transcription',
      description: 'Request server streaming transcription as soon as recording begins.',
      icon: <AudioLines className="h-4 w-4" />,
    },
    {
      key: 'emailNotifications' as const,
      title: 'Email notifications',
      description: 'Send notification emails when SMTP is configured. In-app notifications are always available.',
      icon: <Mail className="h-4 w-4" />,
    },
    {
      key: 'deadlineReminders' as const,
      title: 'Deadline reminders',
      description: 'Create notifications for action items due soon and overdue.',
      icon: <CalendarClock className="h-4 w-4" />,
    },
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <p className="text-xs text-muted-foreground">Theme is stored on your account and in this browser.</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {themeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setTheme(option.value);
                  void update({ theme: option.value });
                }}
                className={cn(
                  'flex flex-col items-center gap-2 rounded-xl border p-4 transition-colors',
                  theme === option.value ? 'border-primary/50 bg-primary/[0.06]' : 'border-border hover:bg-muted/40',
                )}
              >
                {option.icon}
                <span className="text-xs font-medium">{option.label}</span>
                {theme === option.value && <Check className="h-3 w-3 text-primary" />}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Language" htmlFor="pref-language" hint="Used as the transcription language hint.">
              <Select
                id="pref-language"
                value={form.language}
                onChange={(event) => void update({ language: event.target.value })}
              >
                <option value="en">English</option>
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="es">Spanish</option>
                <option value="fr">French</option>
                <option value="de">German</option>
                <option value="hi">Hindi</option>
                <option value="pt">Portuguese</option>
                <option value="ja">Japanese</option>
                <option value="multi">Multi-language</option>
              </Select>
            </Field>
            <Field label="Timezone" htmlFor="pref-timezone" hint="Used when displaying deadlines.">
              <Input
                id="pref-timezone"
                value={form.timezone}
                onChange={(event) => setForm({ ...form, timezone: event.target.value })}
                onBlur={() => void update({ timezone: form.timezone })}
                placeholder="UTC"
              />
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-primary" /> Automation & notifications
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {toggles.map((toggle) => (
            <div key={toggle.key} className="flex items-start justify-between gap-3">
              <div className="flex gap-2.5">
                <span className="mt-0.5 text-muted-foreground">{toggle.icon}</span>
                <div>
                  <p className="text-xs font-medium">{toggle.title}</p>
                  <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{toggle.description}</p>
                </div>
              </div>
              <Switch
                checked={Boolean(form[toggle.key])}
                onCheckedChange={(checked) => void update({ [toggle.key]: checked })}
                label={toggle.title}
              />
            </div>
          ))}
          {saving && <p className="text-[11px] text-muted-foreground">Saving…</p>}
        </CardContent>
      </Card>
    </div>
  );
}

function SecurityTab() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  const sessions = useQuery({ queryKey: ['auth', 'sessions'], queryFn: () => api.sessions() });

  const changePassword = useMutation({
    mutationFn: () => api.changePassword({ currentPassword, newPassword }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      toast.success('Password changed', 'Other sessions were revoked for safety.');
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Could not change your password.'),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSession(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      toast.success('Session revoked');
    },
    onError: (err) => toast.error('Could not revoke session', err instanceof Error ? err.message : undefined),
  });

  const revokeOthers = useMutation({
    mutationFn: () => api.revokeOtherSessions(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      toast.success('Other sessions revoked');
    },
    onError: (err) => toast.error('Could not revoke sessions', err instanceof Error ? err.message : undefined),
  });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary" /> Change password
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              setError(null);
              if (newPassword.length < 8) return setError('New password must be at least 8 characters.');
              if (newPassword !== confirmPassword) return setError('Passwords do not match.');
              changePassword.mutate();
            }}
          >
            {error && (
              <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}
            <Field label="Current password" htmlFor="current-password">
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </Field>
            <Field label="New password" htmlFor="new-password">
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </Field>
            <Field label="Confirm new password" htmlFor="confirm-password">
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </Field>
            <Button type="submit" loading={changePassword.isPending} disabled={!currentPassword || !newPassword}>
              Update password
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2">
            <Laptop className="h-4 w-4 text-accent" /> Active sessions
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            onClick={() => revokeOthers.mutate()}
            loading={revokeOthers.isPending}
          >
            <LogOut className="h-3.5 w-3.5" /> Revoke others
          </Button>
        </CardHeader>
        <CardContent>
          {sessions.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : (
            <div className="space-y-1.5">
              {sessions.data?.map((session) => (
                <div key={session.id} className="flex items-start gap-2.5 rounded-xl border border-border/60 p-2.5">
                  <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    {session.userAgent?.toLowerCase().includes('mobile') ? (
                      <Laptop className="h-3.5 w-3.5" />
                    ) : (
                      <Monitor className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium">
                      {session.userAgent || 'Unknown browser'}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {session.ip || 'unknown IP'} · last used {relativeTime(session.lastUsedAt || session.createdAt)}
                    </p>
                  </div>
                  {session.current ? (
                    <Badge variant="success">This device</Badge>
                  ) : (
                    <button
                      type="button"
                      onClick={() => revoke.mutate(session.id)}
                      className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      aria-label="Revoke session"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <p className="mt-3 text-[10px] leading-4 text-muted-foreground">
            Access tokens live in memory for a short time. Refresh tokens rotate on every use and are stored as httpOnly
            cookies with reuse detection.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function WorkspaceTab() {
  const user = useAuthStore((state) => state.user);
  const health = useQuery({ queryKey: ['health'], queryFn: () => api.health(), staleTime: 30_000 });
  const workspace = useQuery({ queryKey: ['analytics', 'workspace'], queryFn: () => api.workspace() });
  const toast = useToast();
  const [regenerating, setRegenerating] = React.useState(false);

  const regenerate = async () => {
    setRegenerating(true);
    try {
      const result = await api.regenerateInsights();
      toast.success('Insights queued', result.message);
    } catch (error) {
      toast.error('Could not queue insights', error instanceof Error ? error.message : undefined);
    } finally {
      setRegenerating(false);
    }
  };

  if (health.isLoading) return <Skeleton className="h-96 rounded-2xl" />;

  const features = health.data?.features;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-4 w-4 text-primary" /> Runtime configuration
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Honest feature states. Missing keys are surfaced instead of producing fabricated output.
            </p>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <ConfigRow
              icon={<Bot className="h-3.5 w-3.5" />}
              label="AI provider"
              value={features?.llm.configured ? features.llm.label || features.llm.model || 'Configured' : 'Not configured'}
              configured={Boolean(features?.llm.configured)}
              hint={
                features?.llm.configured
                  ? features.llm.limitation
                  : 'Add GEMINI_API_KEY to backend/.env. Until then, summaries use the labelled heuristic analyser.'
              }
            />
            <ConfigRow
              icon={<AudioLines className="h-3.5 w-3.5" />}
              label="Speech-to-text"
              value={features?.speech.configured ? features.speech.label : 'Not configured'}
              configured={Boolean(features?.speech.configured)}
              hint={features?.speech.limitation}
            />
            <ConfigRow
              icon={<Mail className="h-3.5 w-3.5" />}
              label="Email delivery"
              value={features?.email.configured ? 'SMTP configured' : 'Not configured'}
              configured={Boolean(features?.email.configured)}
              hint={features?.email.configured ? undefined : 'Invitation and summary emails will not be sent.'}
            />
            <ConfigRow
              icon={<HardDrive className="h-3.5 w-3.5" />}
              label="Storage"
              value={`${features?.storage.driver || 'local'} · ${features?.storage.retentionDays || 0} day retention`}
              configured
            />
            <ConfigRow
              icon={<Sparkles className="h-4 w-4" />}
              label="Database"
              value={health.data?.database || 'unknown'}
              configured={health.data?.status === 'ok'}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Workspace totals</CardTitle>
            <p className="text-xs text-muted-foreground">Computed from your real records — no placeholder numbers.</p>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-border/60 p-3 text-center">
                <p className="font-display text-xl font-semibold">{workspace.data?.workspace.meetings ?? '—'}</p>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Meetings</p>
              </div>
              <div className="rounded-xl border border-border/60 p-3 text-center">
                <p className="font-display text-xl font-semibold">{workspace.data?.workspace.summaries ?? '—'}</p>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Summaries</p>
              </div>
              <div className="rounded-xl border border-border/60 p-3 text-center">
                <p className="font-display text-xl font-semibold">{workspace.data?.workspace.tasks ?? '—'}</p>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Tasks</p>
              </div>
            </div>
            <div className="mt-3 space-y-2 text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Your role</span>
                <span className="capitalize">{user?.role}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Environment</span>
                <span>{health.data?.environment}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Backend uptime</span>
                <span>{Math.round((health.data?.uptimeSec || 0) / 60)} min</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Jobs queued</span>
                <span>{features?.jobs ? `${features.jobs.queued} queued · ${features.jobs.running} running` : '—'}</span>
              </div>
            </div>
            <Button variant="outline" size="sm" className="mt-3 w-full" onClick={regenerate} loading={regenerating}>
              <Wand2 className="h-3.5 w-3.5" /> Regenerate pending insights
            </Button>
          </CardContent>
        </Card>
      </div>

      {!features?.llm.configured && (
        <FeatureNotice
          tone="info"
          icon={<Wand2 className="h-4 w-4" />}
          title="Heuristic analysis is active"
          description={
            <>
              MeetEase is using its deterministic analyser and labels it as <strong>Heuristic analysis</strong>. Add a
              free Gemini key as <code className="rounded bg-muted px-1">GEMINI_API_KEY</code> in{' '}
              <code className="rounded bg-muted px-1">backend/.env</code>, then restart the backend. No paid APIs are
              used.
            </>
          }
        />
      )}

      {!features?.speech.configured && (
        <FeatureNotice
          tone="warning"
          icon={<AudioLines className="h-4 w-4" />}
          title="Server transcription not configured"
          description={
            <>
              Add <code className="rounded bg-muted px-1">OPENAI_API_KEY</code> to{' '}
              <code className="rounded bg-muted px-1">backend/.env</code>, or install a local model at{' '}
              <code className="rounded bg-muted px-1">models/ggml-base.en.bin</code> with the{' '}
              <code className="rounded bg-muted px-1">whisper-cli</code> binary. Until then, recording is disabled
              — MeetEase never silently falls back to browser speech recognition.
            </>
          }
        />
      )}

      <FeatureNotice
        tone="info"
        icon={<ShieldCheck className="h-4 w-4" />}
        title="Configuration is read from the backend environment"
        description="This page reflects the running server's actual configuration. It cannot change secrets from the browser; update the backend .env and restart."
      />
    </div>
  );
}

function ConfigRow({
  icon,
  label,
  value,
  configured,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  configured: boolean;
  hint?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          {icon} {label}
        </p>
        {hint && <p className="mt-0.5 text-[10px] leading-4 text-muted-foreground">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="max-w-48 truncate text-[11px] text-muted-foreground">{value}</span>
        <Badge variant={configured ? 'success' : 'warning'}>{configured ? 'Ready' : 'Missing'}</Badge>
      </div>
    </div>
  );
}
