'use client';

import React from 'react';
import { Radio, WifiOff } from 'lucide-react';
import type { MatchDTO } from '@krikbuzz/shared';
import { useMatchStore } from '@/store/match-store';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function abbreviateTeam(name: string): string {
  return name.slice(0, 3).toUpperCase();
}

export function ScoreboardHeader({ match }: { match?: MatchDTO }) {
  const connectionStatus = useMatchStore((s) => s.connectionStatus);
  const liveScorecard = useMatchStore((s) => s.scorecard);
  const lastBall = useMatchStore((s) => s.balls[0] ?? null);

  const scorecard = liveScorecard ?? match?.scorecard ?? null;
  const battingTeam = scorecard?.battingTeam ?? 'India';
  const bowlingTeam = scorecard?.bowlingTeam ?? 'Australia';
  const currentInnings = scorecard?.innings ?? match?.currentInnings ?? 1;

  return (
    <Card className="border-primary/30 bg-gradient-to-br from-[#0e1930] via-[#0b1324] to-[#080d1a]">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Badge variant={match?.status === 'LIVE' ? 'live' : 'secondary'}>
              {match?.status === 'LIVE' && (
                <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-primary animate-pulse" />
              )}
              {match?.status ?? 'LIVE'}
            </Badge>
            <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              {match?.name ?? 'Live Match Centre'} · Innings {currentInnings}
            </CardDescription>
          </div>

          {connectionStatus === 'offline' ? (
            <Badge variant="destructive" role="status">
              <WifiOff className="mr-1.5 h-3 w-3" />
              OFFLINE — REPLAYING ON RECONNECT
            </Badge>
          ) : connectionStatus === 'reconnecting' ? (
            <Badge variant="secondary" role="status">
              <Radio className="mr-1.5 h-3 w-3 animate-spin text-amber-400" />
              RECONNECTING...
            </Badge>
          ) : (
            <Badge variant="live" role="status">
              <Radio className="mr-1.5 h-3 w-3 animate-pulse" />
              {connectionStatus === 'connected' ? 'LIVE STREAM' : 'CONNECTING'}
            </Badge>
          )}
        </div>

        <div className="mt-3 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="rounded-md border border-primary/40 bg-primary/15 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                {abbreviateTeam(battingTeam)}
              </span>
              <CardTitle className="text-2xl font-extrabold text-white">{battingTeam}</CardTitle>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              vs{' '}
              <span className="font-mono text-xs font-semibold text-slate-300">
                {abbreviateTeam(bowlingTeam)}
              </span>{' '}
              {bowlingTeam}
            </p>
          </div>

          <div className="text-left sm:text-right" aria-live="polite" aria-atomic="true">
            <div className="font-mono text-4xl font-black tracking-tight text-white">
              {scorecard ? `${scorecard.totalRuns}/${scorecard.wickets}` : '--/--'}
            </div>
            <div className="mt-1 font-mono text-xs text-slate-300">
              Overs:{' '}
              <span className="font-bold text-primary">{scorecard?.overs ?? '0.0'}</span>
              {' · '}
              CRR:{' '}
              <span className="font-semibold text-white">
                {scorecard ? scorecard.runRate.toFixed(2) : '0.00'}
              </span>
            </div>
          </div>
        </div>
      </CardHeader>

      {lastBall && (
        <CardContent className="pt-0">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-4 py-2.5 text-xs text-slate-300">
            <span>
              Last Ball ({lastBall.over}.{lastBall.ball}):{' '}
              <strong className="text-white">{lastBall.batsman}</strong> facing{' '}
              <strong className="text-white">{lastBall.bowler}</strong>
            </span>
            <span className="font-mono font-bold text-primary">
              {lastBall.isWicket
                ? `WICKET (${lastBall.wicketType ?? 'OUT'})`
                : `${lastBall.totalRuns} run${lastBall.totalRuns === 1 ? '' : 's'}${lastBall.extrasType ? ` (${lastBall.extrasType})` : ''}`}
            </span>
          </div>
        </CardContent>
      )}
    </Card>
  );
}
