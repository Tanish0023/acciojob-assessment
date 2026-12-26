'use client';

import React, { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Trophy } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useAuth } from '@/context/auth-context';
import { useMatchStore } from '@/store/match-store';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function getRankBadgeStyle(rank: number): string {
  if (rank === 1) return 'bg-amber-400/20 text-amber-300 border-amber-400/50';
  if (rank === 2) return 'bg-slate-300/20 text-slate-200 border-slate-300/50';
  if (rank === 3) return 'bg-orange-400/20 text-orange-300 border-orange-400/50';
  return 'bg-secondary text-slate-300 border-border';
}

export function LeaderboardPanel({ matchId }: { matchId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const liveLeaderboard = useMatchStore((s) => s.leaderboard);
  const lastScoredAt = useMatchStore((s) => s.lastScoredAt);

  const leaderboardQuery = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: () => apiClient.getLeaderboard(matchId),
  });

  useEffect(() => {
    if (lastScoredAt) {
      void queryClient.invalidateQueries({ queryKey: ['leaderboard', matchId] });
    }
  }, [lastScoredAt, matchId, queryClient]);

  const entries = liveLeaderboard ?? leaderboardQuery.data?.leaderboard ?? [];
  const currentUserEntry = user ? entries.find((e) => e.userId === user.id) : undefined;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg text-white">
              <Trophy className="h-5 w-5 text-primary" />
              Live Leaderboard
            </CardTitle>
            <CardDescription>Exact bucket: 10 pts · Adjacent: 3 pts</CardDescription>
          </div>
          {currentUserEntry && (
            <div className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1 font-mono text-xs font-bold text-primary">
              Your Rank: #{currentUserEntry.rank} ({currentUserEntry.points} pts)
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent>
        {leaderboardQuery.isLoading && entries.length === 0 ? (
          <div className="space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-11 animate-pulse rounded-lg bg-secondary" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="py-8 text-center">
            <Award className="mx-auto h-8 w-8 text-muted-foreground/60" />
            <p className="mt-2 text-sm text-muted-foreground">
              No predictions scored yet. Submit a prediction to claim #1!
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => {
              const isMe = entry.userId === user?.id;
              return (
                <div
                  key={entry.userId}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                    isMe
                      ? 'border-primary/60 bg-primary/10'
                      : entry.rank <= 3
                        ? 'border-border bg-background/80'
                        : 'border-border/70 bg-background/50'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-extrabold ${getRankBadgeStyle(entry.rank)}`}
                    >
                      #{entry.rank}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-white">
                        {entry.name}
                        {isMe && (
                          <span className="ml-2 text-[10px] font-bold uppercase text-primary">
                            (You)
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {entry.correctPredictions} exact prediction
                        {entry.correctPredictions === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-base font-black text-primary">
                    {entry.points}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
