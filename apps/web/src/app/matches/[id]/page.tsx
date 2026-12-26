'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  MessageSquare,
  Radio,
  Send,
  Sparkles,
  Trophy,
} from 'lucide-react';
import type { ChatMessageDTO, CommentaryDTO, PredictionBucket, PredictionDTO } from '@krikbuzz/shared';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/context/auth-context';
import { useMatchStream } from '@/hooks/use-match-stream';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'How many sixes?',
  'Who took the most wickets?',
];

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0 - 5 Runs', hint: 'Tight over / wicket' },
  { value: '6-10', label: '6 - 10 Runs', hint: 'Balanced over' },
  { value: '11+', label: '11+ Runs', hint: 'Big hitting over' },
];

type OverUiState = 'UPCOMING' | 'OPEN' | 'SUBMITTED' | 'LOCKED' | 'SCORED';

export default function MatchPredictionsPage() {
  const params = useParams<{ id: string }>();
  const matchId = params.id;
  const { user, token, isAuthenticated } = useAuth();
  const queryClient = useQueryClient();

  const stream = useMatchStream(matchId);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [selectedOverOffset, setSelectedOverOffset] = useState<number>(1);
  const [questionInput, setQuestionInput] = useState('');
  const [askHistory, setAskHistory] = useState<Array<{ question: string; answer: string }>>([]);
  const [askError, setAskError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);

  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: () => apiClient.getMatches(),
  });

  const commentaryQuery = useQuery({
    queryKey: ['commentary', matchId],
    queryFn: () => apiClient.getCommentaries(matchId),
  });

  const chatHistoryQuery = useQuery({
    queryKey: ['chat-history', matchId],
    queryFn: () => apiClient.getChatHistory(matchId),
  });

  const askMutation = useMutation({
    mutationFn: (q: string) => apiClient.askMatch(matchId, q),
    onMutate: () => setAskError(null),
    onSuccess: (res, q) => {
      setAskHistory((prev) => [{ question: q, answer: res.answer }, ...prev].slice(0, 10));
      setQuestionInput('');
    },
    onError: (err) => {
      setAskError(err instanceof Error ? err.message : 'Unable to answer question');
    },
  });

  const chatMutation = useMutation({
    mutationFn: (text: string) => {
      if (!token) throw new Error('Sign in as a FAN to chat');
      return apiClient.postChatMessage(matchId, token, text);
    },
    onMutate: () => setChatError(null),
    onSuccess: () => {
      setChatInput('');
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setChatError(err.message);
      } else if (err instanceof Error) {
        setChatError(err.message);
      } else {
        setChatError('Failed to send message');
      }
    },
  });

  const myPredictionsQuery = useQuery({
    queryKey: ['my-predictions', matchId],
    queryFn: () => apiClient.getMyPredictions(matchId, token!),
    enabled: Boolean(token),
  });

  const leaderboardQuery = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: () => apiClient.getLeaderboard(matchId),
  });

  // Refresh user predictions & leaderboard whenever a scoring event arrives over WebSocket
  useEffect(() => {
    if (stream.lastScoredAt) {
      void queryClient.invalidateQueries({ queryKey: ['my-predictions', matchId] });
      void queryClient.invalidateQueries({ queryKey: ['leaderboard', matchId] });
    }
  }, [stream.lastScoredAt, matchId, queryClient]);

  const submitMutation = useMutation({
    mutationFn: (payload: { innings: number; over: number; bucket: PredictionBucket }) => {
      if (!token) {
        throw new Error('Sign in as a FAN to submit predictions');
      }
      return apiClient.submitPrediction(matchId, token, payload);
    },
    onMutate: () => {
      setSubmitError(null);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['my-predictions', matchId] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setSubmitError(err.message);
      } else if (err instanceof Error) {
        setSubmitError(err.message);
      } else {
        setSubmitError('Failed to submit prediction');
      }
    },
  });

  const match = matchesQuery.data?.matches.find((m) => m.id === matchId);
  const currentInnings = stream.scorecard?.innings ?? match?.currentInnings ?? 1;
  const legalBalls = stream.scorecard?.legalBalls ?? 0;
  const currentOver = Math.floor(legalBalls / 6);
  const ballsRemainingInOver = 6 - (legalBalls % 6);

  // Target over for prediction: default is next over (currentOver + 1), or user can inspect +2 (upcoming)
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
  const completionInfo = stream.completedOvers[targetKey];
  const isLocked =
    stream.lockedOvers.has(targetKey) ||
    targetOver < currentOver ||
    (targetOver === currentOver && (stream.lastBall?.over ?? -1) >= currentOver);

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

  const activeLeaderboard = stream.leaderboard ?? leaderboardQuery.data?.leaderboard ?? [];
  const scoredPredictions = (myPredictionsQuery.data?.predictions ?? []).filter((p) =>
    Boolean(p.scoredAt),
  );

  const commentaryByBallId = useMemo(() => {
    const map: Record<string, CommentaryDTO> = {};
    for (const c of commentaryQuery.data?.commentaries ?? []) {
      map[c.ballId] = c;
    }
    return { ...map, ...stream.commentaries };
  }, [commentaryQuery.data, stream.commentaries]);

  const mergedChatMessages = useMemo(() => {
    const byId = new Map<string, ChatMessageDTO>();
    for (const m of chatHistoryQuery.data?.messages ?? []) {
      byId.set(m.id, m);
    }
    for (const m of stream.chatMessages) {
      byId.set(m.id, m);
    }
    return Array.from(byId.values());
  }, [chatHistoryQuery.data, stream.chatMessages]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/">
            <ArrowLeft className="h-4 w-4" />
            All Matches
          </Link>
        </Button>

        <Badge variant={stream.status === 'connected' ? 'live' : 'secondary'}>
          <Radio className="mr-1.5 h-3 w-3 animate-pulse" />
          WS: {stream.status.toUpperCase()}
        </Badge>
      </div>

      {/* Live Scoreboard Header */}
      <Card className="border-primary/30 bg-gradient-to-br from-[#0e1930] to-[#0a1020]">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardDescription className="text-xs uppercase tracking-wider text-primary font-semibold">
                {match?.name ?? `Match ${matchId}`}
              </CardDescription>
              <CardTitle className="mt-1 text-2xl font-extrabold text-white">
                {stream.scorecard
                  ? `${stream.scorecard.battingTeam} vs ${stream.scorecard.bowlingTeam}`
                  : 'Connecting to live match stream...'}
              </CardTitle>
            </div>
            <div className="text-right">
              <div className="font-mono text-3xl font-black tracking-tight text-white">
                {stream.scorecard
                  ? `${stream.scorecard.totalRuns}/${stream.scorecard.wickets}`
                  : '--/--'}
              </div>
              <div className="font-mono text-xs text-slate-300">
                Overs: <span className="text-primary font-bold">{stream.scorecard?.overs ?? '0.0'}</span>{' '}
                | CRR: <span className="text-white">{stream.scorecard?.runRate.toFixed(2) ?? '0.00'}</span>{' '}
                | Innings {currentInnings}
              </div>
            </div>
          </div>
        </CardHeader>
        {stream.lastBall && (
          <CardContent className="pt-0">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-4 py-2.5 text-xs text-slate-300">
              <span>
                Last Ball ({stream.lastBall.over}.{stream.lastBall.ball}):{' '}
                <strong className="text-white">{stream.lastBall.batsman}</strong> vs{' '}
                <strong className="text-white">{stream.lastBall.bowler}</strong>
              </span>
              <span className="font-mono font-bold text-primary">
                {stream.lastBall.isWicket
                  ? `WICKET (${stream.lastBall.wicketType ?? 'OUT'})`
                  : `${stream.lastBall.totalRuns} run${stream.lastBall.totalRuns === 1 ? '' : 's'}${stream.lastBall.extrasType ? ` (${stream.lastBall.extrasType})` : ''}`}
              </span>
            </div>
          </CardContent>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Prediction Panel */}
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-lg text-white">
                    <Sparkles className="h-5 w-5 text-primary" />
                    Over Runs Prediction
                  </CardTitle>
                  <CardDescription>
                    Predict total runs scored in Innings {currentInnings}, Over {targetOver + 1} (index{' '}
                    {targetOver})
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

            <CardContent className="space-y-5">
              {/* Status Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-4 py-3">
                <div className="flex items-center gap-2 text-sm">
                  {overState === 'SCORED' && (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-primary" />
                      <span className="font-semibold text-primary">
                        Prediction Scored: +{existingPrediction?.points ?? 0} pts
                      </span>
                    </>
                  )}
                  {overState === 'LOCKED' && (
                    <>
                      <Lock className="h-4 w-4 text-amber-400" />
                      <span className="font-semibold text-amber-300">
                        Over Locked — Predictions Closed
                      </span>
                    </>
                  )}
                  {overState === 'SUBMITTED' && (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-primary" />
                      <span className="font-semibold text-white">
                        Prediction Submitted:{' '}
                        <span className="text-primary">{existingPrediction?.bucket}</span>
                      </span>
                    </>
                  )}
                  {overState === 'OPEN' && (
                    <>
                      <Activity className="h-4 w-4 text-primary" />
                      <span className="font-semibold text-primary">
                        Open for Prediction
                      </span>
                    </>
                  )}
                  {overState === 'UPCOMING' && (
                    <>
                      <Clock className="h-4 w-4 text-slate-300" />
                      <span className="font-semibold text-slate-200">
                        Upcoming Over — Early Prediction Open
                      </span>
                    </>
                  )}
                </div>

                <span className="font-mono text-xs text-muted-foreground">
                  {ballsRemainingInOver} legal ball{ballsRemainingInOver === 1 ? '' : 's'} until over{' '}
                  {currentOver + 1} starts
                </span>
              </div>

              {completionInfo && (
                <div className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm text-slate-200">
                  Over completed with{' '}
                  <strong className="font-mono text-white">{completionInfo.totalRuns} runs</strong>{' '}
                  (Bucket: <strong className="text-primary">{completionInfo.actualBucket}</strong>).
                </div>
              )}

              {submitError && (
                <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-red-400">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              {!isAuthenticated ? (
                <div className="rounded-lg border border-border bg-secondary/40 p-5 text-center">
                  <p className="text-sm text-slate-300">
                    Sign in with a FAN account to submit predictions and earn leaderboard points.
                  </p>
                  <Button asChild size="sm" className="mt-3">
                    <Link href="/login">Sign in to Predict</Link>
                  </Button>
                </div>
              ) : user?.role !== 'FAN' ? (
                <div className="rounded-lg border border-border bg-secondary/40 p-4 text-sm text-muted-foreground">
                  Logged in as <strong className="text-white">{user?.role}</strong>. Predictions are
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
                        className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                          isSelected
                            ? 'border-primary bg-primary/15 text-white ring-1 ring-primary'
                            : disabled
                              ? 'cursor-not-allowed border-border bg-background/40 opacity-50'
                              : 'cursor-pointer border-border bg-background/70 hover:border-primary/60 hover:bg-secondary/60'
                        }`}
                      >
                        <span className="font-mono text-lg font-extrabold text-white">
                          {b.label}
                        </span>
                        <span className="mt-1 text-xs text-muted-foreground">{b.hint}</span>
                        {isSelected && (
                          <Badge variant="live" className="mt-3">
                            Selected
                          </Badge>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Scored History */}
              {scoredPredictions.length > 0 && (
                <div className="space-y-2 pt-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Your Scored Overs
                  </h4>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {scoredPredictions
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
        </div>

        {/* Live Leaderboard */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg text-white">
              <Trophy className="h-5 w-5 text-primary" />
              Live Leaderboard
            </CardTitle>
            <CardDescription>
              Exact bucket: 10 pts · Adjacent: 3 pts
            </CardDescription>
          </CardHeader>
          <CardContent>
            {leaderboardQuery.isLoading && activeLeaderboard.length === 0 ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-10 animate-pulse rounded-md bg-secondary" />
                ))}
              </div>
            ) : activeLeaderboard.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No predictions recorded yet. Be the first fan on the board!
              </p>
            ) : (
              <div className="space-y-2">
                {activeLeaderboard.map((entry) => (
                  <div
                    key={entry.userId}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm ${
                      entry.userId === user?.id
                        ? 'border-primary/50 bg-primary/10'
                        : 'border-border bg-background/50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-xs font-bold text-primary">
                        #{entry.rank}
                      </span>
                      <div className="truncate">
                        <p className="truncate font-semibold text-white">{entry.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {entry.correctPredictions} exact
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-base font-extrabold text-primary">
                      {entry.points}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Phase 4: AI Commentary, Ask the Match & Fan Chat */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* AI Ball Commentary Feed */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg text-white">
              <Sparkles className="h-5 w-5 text-primary" />
              AI Ball Commentary
            </CardTitle>
            <CardDescription>Asynchronous delivery-grounded commentary</CardDescription>
          </CardHeader>
          <CardContent>
            {stream.recentBalls.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Waiting for live deliveries...
              </p>
            ) : (
              <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
                {stream.recentBalls.map((ball) => {
                  const comm = commentaryByBallId[ball.id];
                  return (
                    <div
                      key={ball.id}
                      className="rounded-lg border border-border bg-background/60 p-3 text-sm"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-primary">
                          {ball.over}.{ball.ball}
                        </span>
                        <Badge variant={ball.isWicket ? 'destructive' : 'secondary'}>
                          {ball.isWicket ? 'WICKET' : `${ball.totalRuns} runs`}
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-slate-200">
                        {comm && comm.text ? (
                          comm.text
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Generating commentary...
                          </span>
                        )}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Ask the Match */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg text-white">
              <Bot className="h-5 w-5 text-primary" />
              Ask the Match
            </CardTitle>
            <CardDescription>Answers grounded in live PostgreSQL stats</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => askMutation.mutate(q)}
                  disabled={askMutation.isPending}
                  className="cursor-pointer rounded-full border border-border bg-secondary/60 px-2.5 py-1 text-xs text-slate-200 transition-colors hover:border-primary/60 hover:text-white"
                >
                  {q}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (questionInput.trim()) {
                  askMutation.mutate(questionInput.trim());
                }
              }}
              className="flex gap-2"
            >
              <Input
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                placeholder="Ask about top scorer, run rate..."
                disabled={askMutation.isPending}
              />
              <Button type="submit" size="icon" disabled={askMutation.isPending || !questionInput.trim()}>
                {askMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </form>

            {askError && (
              <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-400">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{askError}</span>
              </div>
            )}

            <div className="max-h-64 space-y-2.5 overflow-y-auto pr-1">
              {askHistory.map((item, idx) => (
                <div key={idx} className="rounded-lg border border-border bg-background/60 p-3 text-xs">
                  <p className="font-semibold text-primary">Q: {item.question}</p>
                  <p className="mt-1 text-slate-200">{item.answer}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Fan Chat */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg text-white">
              <MessageSquare className="h-5 w-5 text-primary" />
              Fan Chat
            </CardTitle>
            <CardDescription>AI-moderated · Max 5 msgs / 10s</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="max-h-64 min-h-40 space-y-2 overflow-y-auto rounded-lg border border-border bg-background/50 p-3">
              {mergedChatMessages.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No messages yet. Say hello to fellow fans!
                </p>
              ) : (
                mergedChatMessages.map((msg) => (
                  <div key={msg.id} className="rounded-md bg-secondary/40 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-primary">{msg.user.name}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-200 break-words">{msg.text}</p>
                  </div>
                ))
              )}
            </div>

            {chatError && (
              <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-400">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{chatError}</span>
              </div>
            )}

            {!isAuthenticated ? (
              <Button asChild size="sm" variant="outline" className="w-full">
                <Link href="/login">Sign in as Fan to Chat</Link>
              </Button>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (chatInput.trim()) {
                    chatMutation.mutate(chatInput.trim());
                  }
                }}
                className="flex gap-2"
              >
                <Input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Cheer for your team..."
                  disabled={chatMutation.isPending}
                />
                <Button type="submit" size="icon" disabled={chatMutation.isPending || !chatInput.trim()}>
                  {chatMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
