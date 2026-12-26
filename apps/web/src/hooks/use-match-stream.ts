'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  ChatMessageDTO,
  CommentaryDTO,
  LeaderboardEntry,
  PredictionBucket,
  ScorecardSummary,
  WsBallPayload,
  WsServerMessage,
} from '@krikbuzz/shared';

function getWsBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_WS_URL) {
    return process.env.NEXT_PUBLIC_WS_URL;
  }
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';
  const stripped = apiUrl.replace(/\/api\/?$/, '');
  return stripped.replace(/^http/, 'ws') + '/ws';
}

export interface OverCompletionInfo {
  totalRuns: number;
  actualBucket: PredictionBucket;
}

export interface MatchStreamState {
  status: 'connecting' | 'connected' | 'reconnecting';
  scorecard: ScorecardSummary | null;
  lastBall: WsBallPayload | null;
  recentBalls: WsBallPayload[];
  lastSeq: number;
  lockedOvers: Set<string>;
  completedOvers: Record<string, OverCompletionInfo>;
  leaderboard: LeaderboardEntry[] | null;
  lastScoredAt: number | null;
  commentaries: Record<string, CommentaryDTO>;
  chatMessages: ChatMessageDTO[];
}

export function useMatchStream(matchId: string): MatchStreamState {
  const [status, setStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [scorecard, setScorecard] = useState<ScorecardSummary | null>(null);
  const [lastBall, setLastBall] = useState<WsBallPayload | null>(null);
  const [recentBalls, setRecentBalls] = useState<WsBallPayload[]>([]);
  const [lastSeq, setLastSeq] = useState(0);
  const [lockedOvers, setLockedOvers] = useState<Set<string>>(() => new Set());
  const [completedOvers, setCompletedOvers] = useState<Record<string, OverCompletionInfo>>({});
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[] | null>(null);
  const [lastScoredAt, setLastScoredAt] = useState<number | null>(null);
  const [commentaries, setCommentaries] = useState<Record<string, CommentaryDTO>>({});
  const [chatMessages, setChatMessages] = useState<ChatMessageDTO[]>([]);

  const lastSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (!active) return;
      const wsUrl = `${getWsBaseUrl()}?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (active) {
          setStatus('connected');
        }
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(event.data as string) as WsServerMessage;
          if (msg.type === 'ball') {
            if (msg.seq > lastSeqRef.current) {
              lastSeqRef.current = msg.seq;
              setLastSeq(msg.seq);
              setLastBall(msg.ball);
              setScorecard(msg.scorecard);
              setRecentBalls((prev) => [msg.ball, ...prev].slice(0, 20));
            }
          } else if (msg.type === 'prediction_locked') {
            const key = `${msg.innings}-${msg.over}`;
            setLockedOvers((prev) => {
              if (prev.has(key)) return prev;
              const next = new Set(prev);
              next.add(key);
              return next;
            });
          } else if (msg.type === 'over_completed') {
            const key = `${msg.innings}-${msg.over}`;
            setCompletedOvers((prev) => ({
              ...prev,
              [key]: { totalRuns: msg.totalRuns, actualBucket: msg.actualBucket },
            }));
          } else if (msg.type === 'prediction_scored') {
            setLastScoredAt(Date.now());
          } else if (msg.type === 'leaderboard_updated') {
            setLeaderboard(msg.leaderboard);
          } else if (msg.type === 'commentary_updated') {
            setCommentaries((prev) => ({
              ...prev,
              [msg.commentary.ballId]: msg.commentary,
            }));
          } else if (msg.type === 'chat_message') {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) {
                return prev;
              }
              return [...prev, msg.message].slice(-100);
            });
          }
        } catch {
          // Ignore malformed server message
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setStatus('reconnecting');
        reconnectTimer = setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      ws?.close();
    };
  }, [matchId]);

  return {
    status,
    scorecard,
    lastBall,
    recentBalls,
    lastSeq,
    lockedOvers,
    completedOvers,
    leaderboard,
    lastScoredAt,
    commentaries,
    chatMessages,
  };
}
