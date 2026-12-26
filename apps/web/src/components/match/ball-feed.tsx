'use client';

import React from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import type { LiveBallItem } from '@/store/match-store';
import { useMatchStore } from '@/store/match-store';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function getBallBadgeInfo(ball: LiveBallItem): { label: string; className: string } {
  if (ball.isWicket) {
    return {
      label: 'W',
      className: 'bg-red-500/20 text-red-400 border-red-500/50',
    };
  }
  if (ball.extrasType === 'WIDE') {
    return {
      label: 'WD',
      className: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    };
  }
  if (ball.extrasType === 'NO_BALL') {
    return {
      label: 'NB',
      className: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    };
  }
  if (ball.runs === 6) {
    return {
      label: '6',
      className: 'bg-primary text-primary-foreground border-primary shadow-sm',
    };
  }
  if (ball.runs === 4) {
    return {
      label: '4',
      className: 'bg-primary/25 text-primary border-primary/60',
    };
  }
  return {
    label: String(ball.totalRuns),
    className: 'bg-secondary text-slate-200 border-border',
  };
}

export function BallFeed() {
  const balls = useMatchStore((s) => s.balls);
  const commentaries = useMatchStore((s) => s.commentaries);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg text-white">
          <Sparkles className="h-5 w-5 text-primary" />
          Ball-by-Ball &amp; AI Commentary
        </CardTitle>
        <CardDescription>
          Live deliveries ordered newest first with asynchronous AI commentary
        </CardDescription>
      </CardHeader>
      <CardContent>
        {balls.length === 0 ? (
          <div className="space-y-3 py-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-lg bg-secondary/60" />
            ))}
            <p className="text-center text-xs text-muted-foreground">
              Waiting for live deliveries...
            </p>
          </div>
        ) : (
          <div className="max-h-[32rem] space-y-2.5 overflow-y-auto pr-1">
            {balls.map((ball) => {
              const badge = getBallBadgeInfo(ball);
              const comm = commentaries[ball.id];
              const isBoundary = !ball.isWicket && (ball.runs === 4 || ball.runs === 6);

              return (
                <div
                  key={ball.id}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    ball.isWicket
                      ? 'border-red-500/40 bg-red-950/20'
                      : isBoundary
                        ? 'border-primary/40 bg-primary/5'
                        : 'border-border bg-background/60'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-black ${badge.className}`}
                      aria-label={`Delivery outcome ${badge.label}`}
                    >
                      {badge.label}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white">
                          <span className="mr-2 font-mono text-primary">
                            {ball.over}.{ball.ball}
                          </span>
                          {ball.bowler} to {ball.batsman}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          #{ball.seq}
                        </span>
                      </div>

                      {ball.isWicket && (
                        <p className="mt-1 text-xs font-semibold text-red-400">
                          OUT! {ball.dismissedPlayer ?? ball.batsman} ({ball.wicketType ?? 'WICKET'})
                        </p>
                      )}

                      <p className="mt-1.5 text-sm text-slate-200">
                        {comm && comm.text ? (
                          comm.text
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Generating AI commentary...
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
