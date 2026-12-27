'use client';

import { useEffect } from 'react';
import type { WsServerMessage } from '@krikbuzz/shared';
import { apiClient } from '@/lib/api-client';
import { useMatchStore } from '@/store/match-store';

function getWsBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_WS_URL) {
    return process.env.NEXT_PUBLIC_WS_URL;
  }
  if (process.env.NEXT_PUBLIC_API_URL) {
    const stripped = process.env.NEXT_PUBLIC_API_URL.replace(/\/api\/?$/, '');
    return stripped.replace(/^http/, 'ws') + '/ws';
  }
  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }
  return 'ws://localhost:4000/ws';
}

export function useMatchStream(matchId: string): void {
  const initMatch = useMatchStore((s) => s.initMatch);
  const setConnectionStatus = useMatchStore((s) => s.setConnectionStatus);
  const hydrateScorecard = useMatchStore((s) => s.hydrateScorecard);
  const hydrateBalls = useMatchStore((s) => s.hydrateBalls);
  const hydrateCommentaries = useMatchStore((s) => s.hydrateCommentaries);
  const hydrateChat = useMatchStore((s) => s.hydrateChat);
  const applyWsMessage = useMatchStore((s) => s.applyWsMessage);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;
    let hasEverConnected = false;
    let pollingMode = false;

    const initialSince = initMatch(matchId);

    const hydrateSnapshot = async (sinceSeq: number) => {
      const results = await Promise.allSettled([
        apiClient.getMatchScorecard(matchId).then((res) => {
          if (active) hydrateScorecard(res.scorecard);
        }),
        apiClient.getMatchBalls(matchId, Math.max(0, sinceSeq - 30)).then((res) => {
          if (active) hydrateBalls(res.balls);
        }),
        apiClient.getCommentaries(matchId).then((res) => {
          if (active) hydrateCommentaries(res.commentaries);
        }),
        apiClient.getChatHistory(matchId).then((res) => {
          if (active) hydrateChat(res.messages);
        }),
      ]);
      return results.some((r) => r.status === 'fulfilled');
    };

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      if (!active || pollTimer) return;
      pollingMode = true;
      setConnectionStatus('connected');

      pollTimer = setInterval(() => {
        if (!active) return;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setConnectionStatus('offline');
          return;
        }
        const sinceSeq = useMatchStore.getState().lastSeq;
        void hydrateSnapshot(sinceSeq).then((ok) => {
          if (active && ok) {
            setConnectionStatus('connected');
          }
        });
      }, 4000);
    };

    // Hydrate recent balls, commentaries, and chat history on mount
    void hydrateSnapshot(initialSince);

    const connect = () => {
      if (!active || pollingMode) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnectionStatus('offline');
        return;
      }

      const sinceSeq = useMatchStore.getState().lastSeq;
      const wsUrl = `${getWsBaseUrl()}?matchId=${encodeURIComponent(matchId)}&since=${sinceSeq}`;
      setConnectionStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (!active) return;
        hasEverConnected = true;
        attempt = 0;
        stopPolling();
        setConnectionStatus('connected');
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(event.data as string) as WsServerMessage;
          applyWsMessage(msg);
        } catch {
          // Ignore malformed server payload
        }
      };

      ws.onclose = () => {
        if (!active) return;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setConnectionStatus('offline');
          return;
        }
        // If WebSocket never succeeded after 2 attempts (e.g. serverless host like Vercel),
        // fall back to HTTP polling instead of spamming failed WS connections.
        if (!hasEverConnected && attempt >= 1) {
          startPolling();
          return;
        }
        setConnectionStatus('reconnecting');
        const delayMs = Math.min(1000 * Math.pow(1.5, attempt), 8000);
        attempt += 1;
        reconnectTimer = setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const handleOnline = () => {
      if (!active) return;
      if (pollingMode) {
        setConnectionStatus('connected');
        void hydrateSnapshot(useMatchStore.getState().lastSeq);
        return;
      }
      attempt = 0;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      connect();
    };

    const handleOffline = () => {
      if (!active) return;
      setConnectionStatus('offline');
      ws?.close();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    connect();

    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      stopPolling();
      ws?.close();
    };
  }, [
    matchId,
    initMatch,
    setConnectionStatus,
    hydrateScorecard,
    hydrateBalls,
    hydrateCommentaries,
    hydrateChat,
    applyWsMessage,
  ]);
}
