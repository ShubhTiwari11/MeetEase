import * as React from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  BookOpen,
  CheckSquare,
  ChevronRight,
  Home,
  LogOut,
  MessageSquareText,
  Moon,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import { Logo, LogoMark } from '@/components/brand/logo';
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipProvider,
} from '@/components/ui';
import { CommandPalette } from '@/components/layout/command-palette';
import { useAuthStore } from '@/store/auth';
import { useThemeStore } from '@/store/theme';
import { api } from '@/lib/api';
import { cn, relativeTime } from '@/lib/utils';
import { useNotificationStream, useSocketConnection } from '@/hooks/useMeetingSocket';

const navItems = [
  { to: '/dashboard', label: 'Home', icon: Home },
  { to: '/library', label: 'Meetings', icon: BookOpen },
  { to: '/tasks', label: 'Tasks', icon: CheckSquare },
  { to: '/ask', label: 'Ask AI', icon: MessageSquareText },
];

const navItemClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'sidebar-item group/item !justify-center gap-3 overflow-hidden !px-0 group-hover/sidebar:!justify-start group-hover/sidebar:!px-3',
    isActive && 'sidebar-item-active',
  );

function NotificationBell() {
  const [open, setOpen] = React.useState(false);
  const navigate = useNavigate();
  const { data, refetch } = useQuery({
    queryKey: ['notifications', 'popover'],
    queryFn: () => api.notifications({ limit: 8 }),
    refetchInterval: 60_000,
  });
  useNotificationStream(() => {
    void refetch();
  });
  const unread = data?.unread || 0;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
          <Bell className="h-[18px] w-[18px]" />
          {unread > 0 && (
            <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-primary" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
          <p className="text-sm font-medium">Notifications</p>
          {unread > 0 && (
            <button
              type="button"
              className="text-[11px] text-primary hover:underline"
              onClick={async () => {
                await api.markAllNotificationsRead();
                void refetch();
              }}
            >
              Mark all read
            </button>
          )}
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {data?.notifications.length ? (
            data.notifications.slice(0, 6).map((item) => (
              <button
                key={item._id}
                type="button"
                onClick={async () => {
                  setOpen(false);
                  if (!item.readAt) await api.markNotificationRead(item._id).catch(() => undefined);
                  void refetch();
                  const meeting = typeof item.meetingId === 'object' ? item.meetingId : null;
                  navigate(meeting ? `/meetings/${meeting._id}` : '/notifications');
                }}
                className={cn(
                  'flex w-full gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted/60',
                  !item.readAt && 'bg-primary/[0.04]',
                )}
              >
                <span
                  className={cn(
                    'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                    item.readAt ? 'bg-border' : 'bg-primary',
                  )}
                />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium">{item.title}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[11px] leading-4 text-muted-foreground">
                    {item.message}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground/70">
                    {relativeTime(item.createdAt)}
                  </span>
                </span>
              </button>
            ))
          ) : (
            <p className="px-3 py-8 text-center text-xs text-muted-foreground">You're all caught up.</p>
          )}
        </div>
        <div className="border-t border-border/60 p-1">
          <Link
            to="/notifications"
            onClick={() => setOpen(false)}
            className="flex items-center justify-center gap-1 rounded-lg px-3 py-2 text-xs font-medium text-primary hover:bg-muted/60"
          >
            View all notifications <ChevronRight className="h-3 w-3" />
          </Link>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({ showName = false }: { showName?: boolean }) {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const { resolved, setTheme } = useThemeStore();
  const navigate = useNavigate();

  if (!user) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex items-center gap-2.5 rounded-xl p-1.5 transition-colors hover:bg-muted/60',
            showName && 'w-full',
          )}
          aria-label="Account menu"
        >
          <Avatar name={user.name} src={user.avatar} size="sm" />
          {showName && (
            <span className="min-w-0 flex-1 overflow-hidden text-left">
              <span className="block truncate text-xs font-medium">{user.name}</span>
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side={showName ? 'top' : 'bottom'} className="w-52">
        <DropdownMenuItem onSelect={() => navigate('/settings')}>
          <Settings className="h-4 w-4" /> Settings
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate('/notifications')}>
          <Bell className="h-4 w-4" /> Notifications
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}
        >
          {resolved === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          Theme
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          destructive
          onSelect={async () => {
            await logout();
            navigate('/login');
          }}
        >
          <LogOut className="h-4 w-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SidebarContent() {
  const location = useLocation();

  return (
    <div className="flex h-full flex-col items-stretch">
      <div className="flex h-16 items-center justify-center">
        <Link to="/dashboard" aria-label="MeetEase home">
          <LogoMark className="h-8 w-8 group-hover/sidebar:hidden" />
          <Logo className="hidden group-hover/sidebar:inline-flex" />
        </Link>
      </div>

      <nav className="mt-4 flex-1 space-y-1 px-3">
        {navItems.map((item) => (
          <Tooltip key={item.to} content={item.label}>
            <NavLink
              to={item.to}
              className={({ isActive }) =>
                navItemClass({
                  isActive:
                    isActive ||
                    (item.to === '/library' && location.pathname.startsWith('/meetings')),
                })
              }
              aria-label={item.label}
            >
              <item.icon className="h-[18px] w-[18px] shrink-0" />
              <span className="whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/sidebar:opacity-100">
                {item.label}
              </span>
            </NavLink>
          </Tooltip>
        ))}
      </nav>

      <div className="px-3 pb-4">
        <div className="flex justify-center group-hover/sidebar:justify-start">
          <div className="overflow-hidden">
            <UserMenu showName={false} />
          </div>
        </div>
      </div>
    </div>
  );
}

function SearchLauncher({ onOpen }: { onOpen: () => void }) {
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        className="hidden h-9 w-full max-w-md items-center gap-2.5 rounded-xl border border-border/70 bg-surface/50 px-3 text-left text-xs text-muted-foreground transition-colors hover:bg-surface sm:flex"
        aria-label="Open command palette"
      >
        <Search className="h-3.5 w-3.5" />
        <span className="flex-1">Search meetings or ask anything…</span>
        <span className="kbd">{isMac ? '⌘' : 'Ctrl'}</span>
        <span className="kbd">K</span>
      </button>
      <Button
        variant="ghost"
        size="icon"
        className="sm:hidden"
        onClick={onOpen}
        aria-label="Search"
      >
        <Search className="h-[18px] w-[18px]" />
      </Button>
    </>
  );
}

export function AppShell() {
  const location = useLocation();
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  useSocketConnection();

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  React.useEffect(() => {
    setPaletteOpen(false);
  }, [location.pathname]);

  return (
    <TooltipProvider>
      <div className="min-h-dvh bg-background">
        <aside className="group/sidebar fixed inset-y-0 left-0 z-30 hidden w-[72px] overflow-hidden border-r border-border/50 bg-surface/40 backdrop-blur-xl transition-[width] duration-200 hover:w-56 lg:block">
          <SidebarContent />
        </aside>

        <div className="relative lg:pl-[72px]">
          <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border/40 bg-background/80 px-4 backdrop-blur-xl sm:px-6">
            <div className="flex items-center gap-2 lg:hidden">
              <Logo hideText compact />
            </div>
            <div className="flex flex-1 items-center justify-center px-2">
              <SearchLauncher onOpen={() => setPaletteOpen(true)} />
            </div>
            <div className="flex items-center gap-1.5">
              <NotificationBell />
              <div className="lg:hidden">
                <UserMenu />
              </div>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1200px] px-5 pb-24 pt-8 sm:px-8 lg:pb-12">
            <Outlet />
          </main>
        </div>

        {/* Mobile bottom tab bar */}
        <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-border/50 bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center gap-1 py-2.5 text-[10px] text-muted-foreground transition-colors',
                  (isActive ||
                    (item.to === '/library' && location.pathname.startsWith('/meetings'))) &&
                    'text-primary',
                )
              }
            >
              <item.icon className="h-5 w-5" />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      </div>
    </TooltipProvider>
  );
}
