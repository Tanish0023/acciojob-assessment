'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertCircle, ArrowRight, Radio, ShieldCheck, Trophy } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '@/context/auth-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export default function HomePage() {
  const { isAuthenticated } = useAuth();

  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: () => apiClient.getMatches(),
  });

  return (
    <div className="space-y-10">
      <section className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-[#0e1930] via-[#0b1324] to-[#070b14] p-8 sm:p-10">
        <div className="max-w-2xl space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            <Radio className="h-3.5 w-3.5 animate-pulse" />
            MATCH CENTRE FOUNDATION
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            Real-Time Cricket, <span className="text-primary">Ball by Ball.</span>
          </h1>
          <p className="text-base text-slate-300">
            Follow live international fixtures, track every delivery in real time, and join the fan
            arena on Krikbuzz Live.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            {isAuthenticated ? (
              <Button asChild size="lg">
                <Link href="/dashboard">
                  Open Dashboard
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            ) : (
              <>
                <Button asChild size="lg">
                  <Link href="/register">
                    Join as Fan
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  <Link href="/login">Sign in</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Trophy className="h-5 w-5 text-primary" />
            <h2 className="text-xl font-bold text-white">Active &amp; Scheduled Matches</h2>
          </div>
        </div>

        {matchesQuery.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2">
            {[1, 2].map((idx) => (
              <Card key={idx} className="animate-pulse">
                <CardHeader>
                  <div className="h-5 w-24 rounded bg-secondary" />
                  <div className="h-6 w-2/3 rounded bg-secondary" />
                </CardHeader>
                <CardContent>
                  <div className="h-12 w-full rounded bg-secondary" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : matchesQuery.isError ? (
          <Card className="border-destructive/40">
            <CardContent className="flex items-center gap-3 py-6 text-red-400">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">Unable to load matches</p>
                <p className="text-sm text-muted-foreground">
                  {matchesQuery.error instanceof Error
                    ? matchesQuery.error.message
                    : 'Please verify the API server is running.'}
                </p>
              </div>
            </CardContent>
          </Card>
        ) : matchesQuery.data && matchesQuery.data.matches.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2">
            {matchesQuery.data.matches.map((match) => {
              const currentInnings = match.innings?.find(
                (inn) => inn.inningsNumber === match.currentInnings,
              );

              return (
                <Card key={match.id} className="transition-colors hover:border-primary/50">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant={match.status === 'LIVE' ? 'live' : 'secondary'}>
                        {match.status === 'LIVE' && (
                          <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-primary animate-pulse" />
                        )}
                        {match.status}
                      </Badge>
                      <span className="font-mono text-xs text-muted-foreground">
                        ID: {match.id}
                      </span>
                    </div>
                    <CardTitle className="pt-2 text-lg text-white">{match.name}</CardTitle>
                    <CardDescription>
                      {currentInnings
                        ? `Innings ${currentInnings.inningsNumber}: ${currentInnings.battingTeam} vs ${currentInnings.bowlingTeam}`
                        : `Innings ${match.currentInnings}`}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center justify-between rounded-lg border border-border bg-background/60 px-4 py-3">
                      <div className="flex items-center gap-2 text-sm text-slate-300">
                        <Activity className="h-4 w-4 text-primary" />
                        <span>Innings {match.currentInnings}</span>
                      </div>
                      <Button size="sm" asChild>
                        <Link href={`/matches/${match.id}`}>
                          Live Predictions
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ) : (
          <Card>
            <CardContent className="py-10 text-center text-muted-foreground">
              No matches found. Run the database seed to initialize the demo match.
            </CardContent>
          </Card>
        )}
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-5 w-5 text-primary" />
              Role-Based Access
            </CardTitle>
            <CardDescription>
              JWT-authenticated fan and admin accounts with protected routes and Zod validation.
            </CardDescription>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="h-5 w-5 text-primary" />
              Event-Sourced Ball Ledger
            </CardTitle>
            <CardDescription>
              Normalized PostgreSQL schema with sequence-ordered deliveries and UTC timestamps.
            </CardDescription>
          </CardHeader>
        </Card>
      </section>
    </div>
  );
}
