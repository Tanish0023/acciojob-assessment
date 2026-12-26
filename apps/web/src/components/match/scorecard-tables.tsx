'use client';

import React, { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, BarChart3 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useMatchStore } from '@/store/match-store';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function ScorecardTables({ matchId }: { matchId: string }) {
  const lastSeq = useMatchStore((s) => s.lastSeq);
  const queryClient = useQueryClient();

  const scorecardQuery = useQuery({
    queryKey: ['match-scorecard', matchId],
    queryFn: () => apiClient.getMatchScorecard(matchId),
  });

  useEffect(() => {
    if (lastSeq > 0) {
      void queryClient.invalidateQueries({ queryKey: ['match-scorecard', matchId] });
    }
  }, [lastSeq, matchId, queryClient]);

  if (scorecardQuery.isLoading) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        {[1, 2].map((i) => (
          <Card key={i} className="animate-pulse">
            <CardHeader>
              <div className="h-5 w-40 rounded bg-secondary" />
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="h-8 w-full rounded bg-secondary" />
              <div className="h-8 w-full rounded bg-secondary" />
              <div className="h-8 w-full rounded bg-secondary" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (scorecardQuery.isError) {
    return (
      <Card className="border-destructive/40">
        <CardContent className="flex items-center gap-2 py-6 text-sm text-red-400">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Unable to load batting and bowling scorecards.</span>
        </CardContent>
      </Card>
    );
  }

  const batting = scorecardQuery.data?.batting ?? [];
  const bowling = scorecardQuery.data?.bowling ?? [];
  const summary = scorecardQuery.data?.scorecard;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Batting Scorecard */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base text-white">
            <BarChart3 className="h-4 w-4 text-primary" />
            Batting — {summary?.battingTeam ?? 'Innings'}
          </CardTitle>
          <CardDescription>Computed from stored ball-by-ball deliveries</CardDescription>
        </CardHeader>
        <CardContent>
          {batting.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No batting deliveries recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3 font-semibold">Batter</th>
                    <th className="px-2 py-2 text-right font-semibold">R</th>
                    <th className="px-2 py-2 text-right font-semibold">B</th>
                    <th className="px-2 py-2 text-right font-semibold">4s</th>
                    <th className="px-2 py-2 text-right font-semibold">6s</th>
                    <th className="py-2 pl-2 text-right font-semibold">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {batting.map((row) => (
                    <tr key={row.batsman} className="hover:bg-secondary/30">
                      <td className="py-2.5 pr-3">
                        <span className="font-semibold text-white">{row.batsman}</span>
                        <span className="ml-2 text-[10px] text-muted-foreground">
                          {row.isOut ? 'out' : 'not out'}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono font-bold text-primary">
                        {row.runs}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-300">
                        {row.ballsFaced}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-300">
                        {row.fours}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-300">
                        {row.sixes}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono text-slate-300">
                        {row.strikeRate.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bowling Scorecard */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base text-white">
            <BarChart3 className="h-4 w-4 text-primary" />
            Bowling — {summary?.bowlingTeam ?? 'Bowling'}
          </CardTitle>
          <CardDescription>Overs, runs conceded, wickets, and economy</CardDescription>
        </CardHeader>
        <CardContent>
          {bowling.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No bowling deliveries recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3 font-semibold">Bowler</th>
                    <th className="px-2 py-2 text-right font-semibold">O</th>
                    <th className="px-2 py-2 text-right font-semibold">R</th>
                    <th className="px-2 py-2 text-right font-semibold">W</th>
                    <th className="py-2 pl-2 text-right font-semibold">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {bowling.map((row) => (
                    <tr key={row.bowler} className="hover:bg-secondary/30">
                      <td className="py-2.5 pr-3 font-semibold text-white">{row.bowler}</td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-300">
                        {row.overs}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-300">
                        {row.runsConceded}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono font-bold text-primary">
                        {row.wickets}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono text-slate-300">
                        {row.economy.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
