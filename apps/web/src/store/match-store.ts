'use client';

import { create } from 'zustand';
import type {
  BallDTO,
  ChatMessageDTO,
  CommentaryDTO,
  LeaderboardEntry,
  PredictionBucket,
  ScorecardSummary,
  WsBallEvent,
  WsBallPayload,
  WsServerMessage,
} from '@krikbuzz/shared';

const SEQ_STORAGE_PREFIX = 'krikbuzz_last_seq_';

export function getPersistedLastSeq(matchId: string): number {
  if (typeof window === 'undefined') return 0;
  const raw = window.localStorage.getItem(`${SEQ_STORAGE_PREFIX}${matchId}`);
  const parsed = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function persistLastSeq(matchId: string, seq: number): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(`${SEQ_STORAGE_PREFIX}${matchId}`, String(seq));
}

export interface LiveBallItem extends WsBallPayload {
  seq: number;
}

export interface OverCompletionInfo {
  totalRuns: number;
  actualBucket: PredictionBucket;
}

export type WsConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

interface MatchState {
  matchId: string | null;
  connectionStatus: WsConnectionStatus;
  lastSeq: number;
  scorecard: ScorecardSummary | null;
  balls: LiveBallItem[];
  lockedOvers: Record<string, true>;
  completedOvers: Record<string, OverCompletionInfo>;
  commentaries: Record<string, CommentaryDTO>;
  chatMessages: ChatMessageDTO[];
  leaderboard: LeaderboardEntry[] | null;
  lastScoredAt: number | null;
}

interface MatchActions {
  initMatch: (matchId: string) => number;
  setConnectionStatus: (status: WsConnectionStatus) => void;
  hydrateScorecard: (scorecard: ScorecardSummary) => void;
  hydrateBalls: (balls: BallDTO[]) => void;
  hydrateCommentaries: (items: CommentaryDTO[]) => void;
  hydrateChat: (messages: ChatMessageDTO[]) => void;
  applyWsMessage: (msg: WsServerMessage) => void;
}

export const useMatchStore = create<MatchState & MatchActions>((set, get) => ({
  matchId: null,
  connectionStatus: 'connecting',
  lastSeq: 0,
  scorecard: null,
  balls: [],
  lockedOvers: {},
  completedOvers: {},
  commentaries: {},
  chatMessages: [],
  leaderboard: null,
  lastScoredAt: null,

  initMatch: (matchId) => {
    const current = get();
    const persistedSeq = getPersistedLastSeq(matchId);
    if (current.matchId === matchId) {
      return Math.max(current.lastSeq, persistedSeq);
    }
    set({
      matchId,
      connectionStatus: 'connecting',
      lastSeq: persistedSeq,
      scorecard: null,
      balls: [],
      lockedOvers: {},
      completedOvers: {},
      commentaries: {},
      chatMessages: [],
      leaderboard: null,
      lastScoredAt: null,
    });
    return persistedSeq;
  },

  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),

  hydrateScorecard: (scorecard) => set({ scorecard }),

  hydrateBalls: (incoming) =>
    set((state) => {
      if (incoming.length === 0) return state;
      const bySeq = new Map<number, LiveBallItem>();
      for (const b of state.balls) {
        bySeq.set(b.seq, b);
      }
      let maxSeq = state.lastSeq;
      for (const b of incoming) {
        if (!bySeq.has(b.seq)) {
          bySeq.set(b.seq, {
            id: b.id,
            seq: b.seq,
            innings: 1,
            over: b.overNumber,
            ball: b.ballNumber,
            runs: b.runs,
            extras: b.extras,
            extrasType: b.extrasType,
            totalRuns: b.totalRuns,
            isLegal: b.isLegal,
            isWicket: b.isWicket,
            wicketType: b.wicketType,
            dismissedPlayer: b.dismissedPlayer,
            batsman: b.batsman,
            bowler: b.bowler,
            createdAt: b.createdAt,
          });
        }
        if (b.seq > maxSeq) maxSeq = b.seq;
      }
      if (state.matchId && maxSeq > state.lastSeq) {
        persistLastSeq(state.matchId, maxSeq);
      }
      const sorted = Array.from(bySeq.values())
        .sort((a, b) => b.seq - a.seq)
        .slice(0, 60);
      return { balls: sorted, lastSeq: maxSeq };
    }),

  hydrateCommentaries: (items) =>
    set((state) => {
      if (items.length === 0) return state;
      const next = { ...state.commentaries };
      for (const item of items) {
        next[item.ballId] = item;
      }
      return { commentaries: next };
    }),

  hydrateChat: (messages) =>
    set((state) => {
      const byId = new Map<string, ChatMessageDTO>();
      for (const m of messages) byId.set(m.id, m);
      for (const m of state.chatMessages) byId.set(m.id, m);
      return { chatMessages: Array.from(byId.values()).slice(-100) };
    }),

  applyWsMessage: (msg) =>
    set((state) => {
      if (msg.type === 'ball') {
        const ballEvent = msg as WsBallEvent;
        // Never overwrite newer state with an older or duplicate seq event
        if (ballEvent.seq <= state.lastSeq) {
          return state;
        }
        if (state.matchId) {
          persistLastSeq(state.matchId, ballEvent.seq);
        }
        const nextBall: LiveBallItem = {
          ...ballEvent.ball,
          seq: ballEvent.seq,
        };
        const deduped = [nextBall, ...state.balls.filter((b) => b.seq !== ballEvent.seq)].slice(
          0,
          60,
        );
        return {
          lastSeq: ballEvent.seq,
          scorecard: ballEvent.scorecard,
          balls: deduped,
        };
      }

      if (msg.type === 'prediction_locked') {
        const key = `${msg.innings}-${msg.over}`;
        if (state.lockedOvers[key]) return state;
        return {
          lockedOvers: { ...state.lockedOvers, [key]: true },
        };
      }

      if (msg.type === 'over_completed') {
        const key = `${msg.innings}-${msg.over}`;
        return {
          completedOvers: {
            ...state.completedOvers,
            [key]: { totalRuns: msg.totalRuns, actualBucket: msg.actualBucket },
          },
        };
      }

      if (msg.type === 'prediction_scored') {
        return { lastScoredAt: Date.now() };
      }

      if (msg.type === 'leaderboard_updated') {
        return { leaderboard: msg.leaderboard };
      }

      if (msg.type === 'commentary_updated') {
        return {
          commentaries: {
            ...state.commentaries,
            [msg.commentary.ballId]: msg.commentary,
          },
        };
      }

      if (msg.type === 'chat_message') {
        if (state.chatMessages.some((m) => m.id === msg.message.id)) {
          return state;
        }
        return {
          chatMessages: [...state.chatMessages, msg.message].slice(-100),
        };
      }

      return state;
    }),
}));
