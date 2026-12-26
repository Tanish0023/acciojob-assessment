'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, AlertCircle, CheckCircle2, Clock, Lock, Sparkles } from 'lucide-react';
import type { PredictionBucket, PredictionDTO } from '@krikbuzz/shared';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/context/auth-context';
import { useMatchStore } from '@/store/match-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/components/ui/toast';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0 - 5 Runs', hint: 'Tight over / wicket' },
  { value: '6-10', label: '6 - 10 Runs', hint: 'Balanced over' },
  { value: '11+', label: '11+ Runs', hint: 'Big hitting over' },
];

type OverUiState = 'UPCOMING' | 'OPEN' | 'SUBMITTED' | 'LOCKED' | 'SCORED';

export function PredictionsPanel({
  matchId,
  fallbackInnings,
}: {
  matchId: string;
  fallbackInnings: number;
}) {
  const { user, token, isAuthenticated } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const scorecard = useMatchStore((s) => s.scorecard);
  const lastBall = useMatchStore((s) => s.balls[0] ?? null);
  const lockedOvers = useMatchStore((s) => s.lockedOvers);
  const completedOvers = useMatchStore((s) => s.completedOvers);
  const lastScoredAt = useMatchStore((s) => s.lastScoredAt);

  const [selectedOverOffset, setSelectedOverOffset] = useState<number>(1);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const myPredictionsQuery = useQuery({
    queryKey: ['my-predictions', matchId],
    queryFn: () => apiClient.getMyPredictions(matchId, token),
    enabled: isAuthenticated,
  });

  useEffect(() => {
    if (lastScoredAt && isAuthenticated) {
      void queryClient.invalidateQueries({ queryKey: ['my-predictions', matchId] });
    }
  }, [lastScoredAt, isAuthenticated, matchId, queryClient]);

  const submitMutation = useMutation({
    mutationFn: (payload: { innings: number; over: number; bucket: PredictionBucket }) =>
      apiClient.submitPrediction(matchId, token, payload),
    onMutate: () => setSubmitError(null),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['my-predictions', matchId] });
      toast({
        variant: 'success',
        title: 'Prediction locked in!',
        description: `Over ${res.prediction.over + 1}: ${res.prediction.bucket} runs`,
      });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to submit prediction';
      setSubmitError(msg);
      toast({ variant: 'error', title: 'Prediction rejected', description: msg });
    },
  });

  const currentInnings = scorecard?.innings ?? fallbackInnings;
  const legalBalls = scorecard?.legalBalls ?? 0;
  const currentOver = Math.floor(legalBalls / 6);
  const ballsRemainingInOver = 6 - (legalBalls % 6);
  const targetOver = currentOver + selectedOverOffset;

  const myPredictionsMap = useMemo(() => {
    const map = new Map<string, PredictionDTO>();
    for (const p of myPredictionsQuery.data?.predictions ?? []) {
      map.set(`${p.innings}-${p.over}`, p);
    }
    return map;
  }, [myPredictionsQuery.data]);

  const targetKey = `${currentInnings}-${targetOver}`;
  const existingPrediction = myPredictionsMap.get(targetKey);
  const completionInfo = completedOvers[targetKey];
  const isLocked =
    Boolean(lockedOvers[targetKey]) ||
    targetOver < currentOver ||
    (targetOver === currentOver && (lastBall?.over ?? -1) >= currentOver);

  let overState: OverUiState = 'OPEN';
  if (existingPrediction?.scoredAt) {
    overState = 'SCORED';
  } else if (isLocked) {
    overState = 'LOCKED';
  } else if (existingPrediction) {
    overState = 'SUBMITTED';
  } else if (selectedOverOffset > 1) {
    overState = 'UPCOMING';
  }

  const scoredHistory = (myPredictionsQuery.data?.predictions ?? []).filter((p) =>
    Boolean(p.scoredAt),
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg text-white">
              <Sparkles className="h-5 w-5 text-primary" />
              Over Runs Prediction
            </CardTitle>
            <CardDescription>
              Innings {currentInnings} · Over {targetOver + 1} (10 pts exact, 3 pts adjacent)
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={selectedOverOffset === 1 ? 'default' : 'outline'}
              onClick={() => setSelectedOverOffset(1)}
            >
              Next Over (#{currentOver + 1})
            </Button>
            <Button
              size="sm"
              variant={selectedOverOffset === 2 ? 'default' : 'outline'}
              onClick={() => setSelectedOverOffset(2)}
            >
              Upcoming (#{currentOver + 2})
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-4 py-3 text-sm">
          <div className="flex items-center gap-2">
            {overState === 'SCORED' && (
              <>
                <CheckCircle2 className="h-4 w-4 text-primary" />
                <span className="font-semibold text-primary">
                  Scored: +{existingPrediction?.points ?? 0} pts
                </span>
              </>
            )}
            {overState === 'LOCKED' && (
              <>
                <Lock className="h-4 w-4 text-amber-400" />
                <span className="font-semibold text-amber-300">Over Locked — Closed</span>
              </>
            )}
            {overState === 'SUBMITTED' && (
              <>
                <CheckCircle2 className="h-4 w-4 text-primary" />
                <span className="font-semibold text-white">
                  Submitted: <span className="text-primary">{existingPrediction?.bucket}</span>
                </span>
              </>
            )}
            {overState === 'OPEN' && (
              <>
                <Activity className="h-4 w-4 text-primary" />
                <span className="font-semibold text-primary">Open for Prediction</span>
              </>
            )}
            {overState === 'UPCOMING' && (
              <>
                <Clock className="h-4 w-4 text-slate-300" />
                <span className="font-semibold text-slate-200">Upcoming Over — Early Open</span>
              </>
            )}
          </div>
          <span className="font-mono text-xs text-muted-foreground">
            {ballsRemainingInOver} legal ball{ballsRemainingInOver === 1 ? '' : 's'} left in over{' '}
            {currentOver + 1}
          </span>
        </div>

        {completionInfo && (
          <div className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-2 text-xs text-slate-200">
            Completed: <strong className="font-mono text-white">{completionInfo.totalRuns} runs</strong>{' '}
            (Actual: <strong className="text-primary">{completionInfo.actualBucket}</strong>)
          </div>
        )}

        {submitError && (
          <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {!isAuthenticated ? (
          <div className="rounded-lg border border-border bg-secondary/40 p-5 text-center">
            <p className="text-sm text-slate-300">
              Sign in as a FAN to submit over predictions and earn points.
            </p>
            <Button asChild size="sm" className="mt-3">
              <Link href="/login">Sign in to Predict</Link>
            </Button>
          </div>
        ) : user?.role !== 'FAN' ? (
          <div className="rounded-lg border border-border bg-secondary/40 p-4 text-xs text-muted-foreground">
            Signed in as <strong className="text-white">{user?.role}</strong>. Predictions are
            restricted to <strong className="text-primary">FAN</strong> accounts.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {BUCKETS.map((b) => {
              const isSelected = existingPrediction?.bucket === b.value;
              const disabled =
                Boolean(existingPrediction) ||
                overState === 'LOCKED' ||
                overState === 'SCORED' ||
                submitMutation.isPending;

              return (
                <button
                  key={b.value}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    submitMutation.mutate({
                      innings: currentInnings,
                      over: targetOver,
                      bucket: b.value,
                    })
                  }
                  className={`flex flex-col items-start rounded-xl border p-4 text-left transition-colors ${
                    isSelected
                      ? 'border-primary bg-primary/15 text-white ring-1 ring-primary'
                      : disabled
                        ? 'cursor-not-allowed border-border bg-background/40 opacity-50'
                        : 'cursor-pointer border-border bg-background/70 hover:border-primary/60 hover:bg-secondary/60'
                  }`}
                >
                  <span className="font-mono text-lg font-extrabold text-white">{b.label}</span>
                  <span className="mt-1 text-xs text-muted-foreground">{b.hint}</span>
                  {isSelected && (
                    <Badge variant="live" className="mt-3">
                      Submitted
                    </Badge>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {scoredHistory.length > 0 && (
          <div className="space-y-2 pt-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Your Scored Predictions
            </h4>
            <div className="grid gap-2 sm:grid-cols-2">
              {scoredHistory
                .slice()
                .reverse()
                .slice(0, 6)
                .map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-border bg-background/50 px-3 py-2 text-xs"
                  >
                    <span className="text-slate-300">
                      Inn {p.innings} · Over {p.over + 1}{' '}
                      <span className="font-mono text-slate-400">({p.bucket})</span>
                    </span>
                    <span
                      className={`font-mono font-bold ${
                        (p.points ?? 0) > 0 ? 'text-primary' : 'text-slate-400'
                      }`}
                    >
                      +{p.points ?? 0} pts
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
