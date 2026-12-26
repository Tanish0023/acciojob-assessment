import type { Server as HttpServer, IncomingMessage } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { WsQuerySchema, type WsBallEvent, type WsServerMessage } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { metrics } from '../lib/metrics';
import { onMatchEvent } from '../lib/redis';
import { computeScorecardFromBalls } from '../services/scoring';

interface ConnectedClient {
  ws: WebSocket;
  matchId: string;
  state: 'replaying' | 'live';
  buffer: WsBallEvent[];
  lastSentSeq: number;
  isAlive: boolean;
  unsubscribe: (() => void) | null;
}

const HEARTBEAT_INTERVAL_MS = 30_000;

function sendJson(ws: WebSocket, payload: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function closeWithError(ws: WebSocket, code: number, errCode: string, message: string): void {
  sendJson(ws, { type: 'error', code: errCode, message });
  ws.close(code, message.slice(0, 120));
}

export function attachWebSocketServer(httpServer: HttpServer): {
  wss: WebSocketServer;
  close: () => Promise<void>;
} {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<ConnectedClient>();

  const heartbeatInterval = setInterval(() => {
    for (const client of clients) {
      if (!client.isAlive) {
        logger.debug({ matchId: client.matchId }, 'Terminating unresponsive WebSocket client');
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  httpServer.on('upgrade', (request: IncomingMessage, socket, head) => {
    try {
      const host = request.headers.host ?? 'localhost';
      const url = new URL(request.url ?? '/', `http://${host}`);

      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, _request: IncomingMessage, url: URL) => {
    const parsedQuery = WsQuerySchema.safeParse({
      matchId: url.searchParams.get('matchId'),
      since: url.searchParams.get('since') ?? '0',
    });

    if (!parsedQuery.success) {
      const msg = parsedQuery.error.issues.map((i) => i.message).join('; ');
      closeWithError(ws, 1008, 'INVALID_QUERY', msg);
      return;
    }

    const { matchId, since } = parsedQuery.data;

    const client: ConnectedClient = {
      ws,
      matchId,
      state: 'replaying',
      buffer: [],
      lastSentSeq: since,
      isAlive: true,
      unsubscribe: null,
    };

    clients.add(client);
    metrics.incWsConnection();

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (client.unsubscribe) {
        client.unsubscribe();
        client.unsubscribe = null;
      }
      if (clients.delete(client)) {
        metrics.decWsConnection();
      }
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const msg = JSON.parse(text) as { type?: string };
        if (msg && msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        sendJson(ws, {
          type: 'error',
          code: 'MALFORMED_MESSAGE',
          message: 'Invalid JSON message',
        });
      }
    });

    ws.on('close', cleanup);
    ws.on('error', (err) => {
      logger.warn({ matchId, err: err.message }, 'WebSocket client error');
      cleanup();
    });

    try {
      // Step 1 & 2: Register client for live events immediately (before DB queries)
      // and buffer any live ball events arriving during match validation / replay.
      client.unsubscribe = onMatchEvent(matchId, (event: WsServerMessage) => {
        if (client.ws.readyState !== WebSocket.OPEN) {
          return;
        }
        if (event.type !== 'ball') {
          if (client.state === 'live') {
            sendJson(client.ws, event);
          }
          return;
        }
        if (client.state === 'replaying') {
          client.buffer.push(event);
          return;
        }
        if (event.seq > client.lastSentSeq) {
          client.lastSentSeq = event.seq;
          sendJson(client.ws, event);
        }
      });

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });

      if (!match) {
        cleanup();
        closeWithError(ws, 1008, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
        return;
      }

      if (ws.readyState !== WebSocket.OPEN) {
        cleanup();
        return;
      }

      // Step 3: Query persisted balls where seq > since
      const missedBalls = await prisma.ball.findMany({
        where: {
          matchId,
          seq: { gt: since },
        },
        include: {
          innings: {
            select: {
              inningsNumber: true,
              battingTeam: true,
              bowlingTeam: true,
            },
          },
        },
        orderBy: { seq: 'asc' },
      });

      if (ws.readyState !== WebSocket.OPEN) {
        cleanup();
        return;
      }

      // Maintain running scorecard per innings for accurate replay events
      const inningsBallsMap = new Map<
        string,
        Array<{ totalRuns: number; isLegal: boolean; isWicket: boolean }>
      >();

      if (missedBalls.length > 0) {
        const distinctInningsIds = Array.from(new Set(missedBalls.map((b) => b.inningsId)));
        for (const innId of distinctInningsIds) {
          const priorForInnings = await prisma.ball.findMany({
            where: {
              inningsId: innId,
              seq: { lte: since },
            },
            select: { totalRuns: true, isLegal: true, isWicket: true },
            orderBy: { seq: 'asc' },
          });
          inningsBallsMap.set(innId, priorForInnings);
        }
      }

      // Step 4: Send replay events in ascending seq order
      for (const ball of missedBalls) {
        if (ball.seq <= client.lastSentSeq) {
          continue;
        }

        const runningBalls = inningsBallsMap.get(ball.inningsId) ?? [];
        runningBalls.push({
          totalRuns: ball.totalRuns,
          isLegal: ball.isLegal,
          isWicket: ball.isWicket,
        });
        inningsBallsMap.set(ball.inningsId, runningBalls);

        const scorecard = computeScorecardFromBalls(
          {
            matchId,
            inningsNumber: ball.innings.inningsNumber,
            battingTeam: ball.innings.battingTeam,
            bowlingTeam: ball.innings.bowlingTeam,
          },
          runningBalls,
        );

        const replayEvent: WsBallEvent = {
          type: 'ball',
          seq: ball.seq,
          ball: {
            id: ball.id,
            innings: ball.innings.inningsNumber,
            over: ball.overNumber,
            ball: ball.ballNumber,
            runs: ball.runs,
            extras: ball.extras,
            extrasType: ball.extrasType,
            totalRuns: ball.totalRuns,
            isLegal: ball.isLegal,
            isWicket: ball.isWicket,
            wicketType: ball.wicketType,
            dismissedPlayer: ball.dismissedPlayer,
            batsman: ball.batsman,
            bowler: ball.bowler,
            createdAt: ball.createdAt.toISOString(),
          },
          scorecard,
        };

        client.lastSentSeq = ball.seq;
        sendJson(ws, replayEvent);
      }

      // Step 5 & 6: Flush buffered events in ascending order, deduplicating by seq
      client.buffer.sort((a, b) => a.seq - b.seq);
      for (const bufferedEvent of client.buffer) {
        if (bufferedEvent.seq > client.lastSentSeq) {
          client.lastSentSeq = bufferedEvent.seq;
          sendJson(ws, bufferedEvent);
        }
      }
      client.buffer = [];

      // Step 7: Transition to live streaming
      client.state = 'live';
    } catch (err) {
      logger.error(
        { matchId, err: err instanceof Error ? err.message : String(err) },
        'Error initializing WebSocket client',
      );
      cleanup();
      closeWithError(ws, 1011, 'INTERNAL_ERROR', 'Failed to initialize match stream');
    }
  });

  const close = async (): Promise<void> => {
    clearInterval(heartbeatInterval);
    for (const client of clients) {
      if (client.unsubscribe) {
        client.unsubscribe();
      }
      client.ws.terminate();
    }
    clients.clear();
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  };

  return { wss, close };
}
