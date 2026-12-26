'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  MessageSquare,
  Radio,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function abbreviateTeam(name: string): string {
  return name.slice(0, 3).toUpperCase();
}

export default function HomePage() {
  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: () => apiClient.getMatches(),
    refetchInterval: 10_000,
  });

  const demoMatch = matchesQuery.data?.matches.find((m) => m.id === 'demo') ?? matchesQuery.data?.matches[0];

  return (
    <div className="space-y-8">
      {/* Hero / Featured Live Match */}
      <section className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-[#0e1930] via-[#0b1324] to-[#070b14] p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-xl space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              KRIKBUZZ LIVE MATCH CENTRE
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
              Every Delivery, <span className="text-primary">Live &amp; Grounded.</span>
            </h1>
            <p className="text-sm text-slate-300 sm:text-base">
              Real-time ball-by-ball scoreboard, AI commentary, over predictions, live fan chat,
              and database-grounded match Q&amp;A.
            </p>
          </div>

          {/* Prominent Demo Match Card */}
          <div className="w-full lg:max-w-md">
            {matchesQuery.isLoading ? (
              <Card className="animate-pulse border-primary/20 bg-card/80">
                <CardHeader>
                  <div className="h-4 w-24 rounded bg-secondary" />
                  <div className="mt-2 h-6 w-3/4 rounded bg-secondary" />
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="h-12 w-full rounded bg-secondary" />
                  <div className="h-10 w-full rounded bg-secondary" />
                </CardContent>
              </Card>
            ) : matchesQuery.isError ? (
              <Card className="border-destructive/40 bg-card/90">
                <CardContent className="flex items-center gap-3 py-6 text-red-400">
                  <AlertCircle className="h-5 w-5 shrink-0" />
                  <div className="text-sm">
                    <p className="font-semibold">Unable to load live match</p>
                    <p className="text-xs text-muted-foreground">
                      {matchesQuery.error instanceof Error
                        ? matchesQuery.error.message
                        : 'Verify the API server is running.'}
                    </p>
                  </div>
                </CardContent>
              </Card>
            ) : demoMatch ? (
              <Card className="border-primary/40 bg-card/95 shadow-xl">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <Badge variant={demoMatch.status === 'LIVE' ? 'live' : 'secondary'}>
                      {demoMatch.status === 'LIVE' && (
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-primary animate-pulse" />
                      )}
                      {demoMatch.status}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground">
                      Innings {demoMatch.scorecard?.innings ?? demoMatch.currentInnings}
                    </span>
                  </div>
                  <CardTitle className="pt-1 text-lg text-white">{demoMatch.name}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between rounded-xl border border-border bg-background/70 px-4 py-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-primary">
                          {abbreviateTeam(demoMatch.scorecard?.battingTeam ?? 'IND')}
                        </span>
                        <span className="text-sm font-semibold text-white">
                          {demoMatch.scorecard?.battingTeam ?? 'India'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        vs {demoMatch.scorecard?.bowlingTeam ?? 'Australia'}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-2xl font-black tracking-tight text-white">
                        {demoMatch.scorecard
                          ? `${demoMatch.scorecard.totalRuns}/${demoMatch.scorecard.wickets}`
                          : '0/0'}
                      </div>
                      <div className="font-mono text-xs text-slate-300">
                        Ov <span className="font-bold text-primary">{demoMatch.scorecard?.overs ?? '0.0'}</span>
                        {' · '}CRR{' '}
                        <span className="font-semibold text-white">
                          {demoMatch.scorecard?.runRate.toFixed(2) ?? '0.00'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Button asChild className="w-full" size="lg">
                    <Link href={`/matches/${demoMatch.id}`}>
                      View Match Centre
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                  No matches found. Seed the database to initialize the demo match.
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </section>

      {/* Feature Quick Links */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="transition-colors hover:border-primary/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-white">
              <Activity className="h-4 w-4 text-primary" />
              Live Scorecard
            </CardTitle>
            <CardDescription>
              Full batting &amp; bowling tables computed from immutable delivery events.
            </CardDescription>
          </CardHeader>
        </Card>
        <Card className="transition-colors hover:border-primary/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-white">
              <Sparkles className="h-4 w-4 text-primary" />
              Over Predictions
            </CardTitle>
            <CardDescription>
              Predict 0-5, 6-10, or 11+ runs before each over starts and climb the leaderboard.
            </CardDescription>
          </CardHeader>
        </Card>
        <Card className="transition-colors hover:border-primary/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-white">
              <MessageSquare className="h-4 w-4 text-primary" />
              AI-Moderated Chat
            </CardTitle>
            <CardDescription>
              Real-time fan room protected by structured AI moderation and Redis rate limiting.
            </CardDescription>
          </CardHeader>
        </Card>
        <Card className="transition-colors hover:border-primary/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-white">
              <Trophy className="h-4 w-4 text-primary" />
              Ask the Match
            </CardTitle>
            <CardDescription>
              Ask natural-language questions backed by authoritative PostgreSQL queries.
            </CardDescription>
          </CardHeader>
        </Card>
      </section>
    </div>
  );
}
