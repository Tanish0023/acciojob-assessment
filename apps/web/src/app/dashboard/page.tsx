'use client';

import React from 'react';
import { Mail, Shield, UserCheck } from 'lucide-react';
import { ProtectedRoute } from '@/components/protected-route';
import { useAuth } from '@/context/auth-context';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function DashboardContent() {
  const { user } = useAuth();

  if (!user) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-white">Fan Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Protected session view for authenticated Krikbuzz Live accounts.
          </p>
        </div>
        <Badge variant={user.role === 'ADMIN' ? 'live' : 'secondary'} className="w-fit">
          ROLE: {user.role}
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-primary" />
              Account Name
            </CardDescription>
            <CardTitle className="text-lg text-white">{user.name}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-xs text-muted-foreground">ID: {user.id}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-primary" />
              Email Address
            </CardDescription>
            <CardTitle className="text-lg text-white break-all">{user.email}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">Verified JWT identity</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary" />
              Access Level
            </CardDescription>
            <CardTitle className="text-lg text-primary">{user.role}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              {user.role === 'ADMIN'
                ? 'Full administrative privileges enabled.'
                : 'Standard fan permissions active.'}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <ProtectedRoute>
      <DashboardContent />
    </ProtectedRoute>
  );
}
