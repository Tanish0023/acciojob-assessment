'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  Home,
  LogIn,
  LogOut,
  MessageSquare,
  Radio,
  Sparkles,
  Trophy,
  User,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { label: 'Home', href: '/', icon: Home, matchPath: '/' },
  { label: 'Live Match', href: '/matches/demo', icon: Radio, matchPath: '/matches/demo', tab: null },
  {
    label: 'Predictions',
    href: '/matches/demo?tab=predictions',
    icon: Sparkles,
    matchPath: '/matches/demo',
    tab: 'predictions',
  },
  {
    label: 'Leaderboard',
    href: '/matches/demo?tab=leaderboard',
    icon: Trophy,
    matchPath: '/matches/demo',
    tab: 'leaderboard',
  },
  {
    label: 'Fan Zone',
    href: '/matches/demo?tab=fanzone',
    icon: MessageSquare,
    matchPath: '/matches/demo',
    tab: 'fanzone',
  },
  { label: 'Profile', href: '/dashboard', icon: User, matchPath: '/dashboard' },
] as const;

export function Navbar() {
  const { user, isAuthenticated, isLoading, logout } = useAuth();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const activeTab = searchParams.get('tab');

  const isItemActive = (item: (typeof NAV_ITEMS)[number]) => {
    if (item.matchPath === '/') {
      return pathname === '/';
    }
    if (item.matchPath === '/dashboard') {
      return pathname === '/dashboard';
    }
    if (pathname.startsWith('/matches/')) {
      if ('tab' in item) {
        return item.tab ? activeTab === item.tab : !activeTab || activeTab === 'live';
      }
    }
    return false;
  };

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2.5 text-lg font-extrabold tracking-tight text-white"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Activity className="h-5 w-5" />
            </span>
            <span>
              KRIK<span className="text-primary">BUZZ</span>
            </span>
            <Badge variant="live" className="hidden sm:inline-flex">
              LIVE
            </Badge>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = isItemActive(item);
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  className={cn(
                    'flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary/15 text-primary'
                      : 'text-slate-300 hover:bg-secondary hover:text-white',
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {isLoading ? (
              <div className="h-8 w-24 animate-pulse rounded-md bg-secondary" />
            ) : isAuthenticated && user ? (
              <>
                <Link
                  href="/dashboard"
                  className="hidden items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 transition-colors hover:border-primary/50 sm:flex"
                >
                  <span className="text-xs font-medium text-slate-200">{user.name}</span>
                  <Badge variant={user.role === 'ADMIN' ? 'live' : 'secondary'}>
                    {user.role}
                  </Badge>
                </Link>
                <Button variant="ghost" size="sm" onClick={() => void handleLogout()}>
                  <LogOut className="h-4 w-4" />
                  <span className="hidden sm:inline">Sign out</span>
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/login">
                    <LogIn className="h-4 w-4" />
                    <span>Sign in</span>
                  </Link>
                </Button>
                <Button size="sm" asChild>
                  <Link href="/register">
                    <UserPlus className="h-4 w-4" />
                    <span className="hidden sm:inline">Sign up</span>
                  </Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed right-0 bottom-0 left-0 z-40 border-t border-border bg-background/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-6">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isItemActive(item);
            return (
              <Link
                key={item.label}
                href={item.href}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-medium transition-colors',
                  active ? 'text-primary' : 'text-slate-400 hover:text-white',
                )}
              >
                <Icon className="h-4 w-4" />
                <span className="truncate max-w-full px-1">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
