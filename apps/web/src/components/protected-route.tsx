'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import type { UserRole } from '@krikbuzz/shared';
import { useAuth } from '@/context/auth-context';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredRole?: UserRole;
}

export function ProtectedRoute({ children, requiredRole }: ProtectedRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isLoading, isAuthenticated, router]);

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm font-medium">Verifying session...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return null;
  }

  if (requiredRole && user.role !== requiredRole) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <div className="rounded-xl border border-destructive/40 bg-card p-8">
          <h2 className="text-xl font-bold text-white">Access Restricted</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            This area requires <span className="font-semibold text-primary">{requiredRole}</span>{' '}
            permissions.
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
