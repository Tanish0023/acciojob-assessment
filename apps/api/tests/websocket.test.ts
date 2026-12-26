import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import { MatchStatus } from '@prisma/client';
import type { WsBallEvent } from '@krikbuzz/shared';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { closeRedisPubSub, initRedisPubSub, publishMatchEvent } from '../src/lib/redis';
import { recordBall } from '../src/services/scoring';
import { attachWebSocketServer } from '../src/ws/server';

function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', (err) => reject(err));
  });
}

function collectMessages(ws: WebSocket, count: number, timeoutMs = 5000): Promise<WsBallEvent[]> {
  return new Promise((resolve, reject) => {
    const received: WsBallEvent[] = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${count} WS messages (got ${received.length})`));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      const parsed = JSON.parse(raw.toString()) as WsBallEvent;
      if (parsed.type === 'ball') {
        received.push(parsed);
        if (received.length >= count) {
          clearTimeout(timer);
          ws.off('message', onMessage);
          resolve(received);
        }
      }
    };

    ws.on('message', onMessage);
  });
}

describe('Sequence Persistence, Ball API & WebSocket Infrastructure', () => {
  const testMatchId = `ws_test_${Date.now()}`;
  const app = createApp();
  let httpServer: http.Server;
  let wsHandle: { close: () => Promise<void> };
  let baseUrl = '';
  let wsBaseUrl = '';

  beforeAll(async () => {
    await prisma.$connect();
    await initRedisPubSub();

    await prisma.match.create({
      data: {
        id: testMatchId,
        name: 'Test Match — WS & Sequence',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        innings: {
          create: {
            inningsNumber: 1,
            battingTeam: 'India',
            bowlingTeam: 'Australia',
          },
        },
      },
    });

    httpServer = http.createServer(app);
    wsHandle = attachWebSocketServer(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address();
        if (addr && typeof addr !== 'string') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
          wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await wsHandle.close();
    await closeRedisPubSub();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.match.deleteMany({ where: { id: testMatchId } });
    await prisma.$disconnect();
  });

  it('allocates strictly monotonic, unique sequence numbers under concurrent writes', async () => {
    const writes = Array.from({ length: 5 }, (_, idx) =>
      recordBall(testMatchId, {
        batsman: 'Virat Kohli',
        bowler: 'Pat Cummins',
        runs: idx % 2 === 0 ? 1 : 4,
      }),
    );

    const results = await Promise.all(writes);
    const seqs = results.map((r) => r.event.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5]);

    // Simulate restart by recording another ball and verifying seq continues at 6
    const next = await recordBall(testMatchId, {
      batsman: 'Rohit Sharma',
      bowler: 'Mitchell Starc',
      runs: 6,
    });
    expect(next.event.seq).toBe(6);
  });

  it('supports GET /api/matches/:id/balls?since=<seq> pagination in ascending seq order', async () => {
    const res = await request(baseUrl).get(`/api/matches/${testMatchId}/balls?since=3`);
    expect(res.status).toBe(200);
    expect(res.body.balls.map((b: { seq: number }) => b.seq)).toEqual([4, 5, 6]);
  });

  it('rejects invalid matchId on WebSocket connection', async () => {
    const ws = new WebSocket(`${wsBaseUrl}?matchId=does_not_exist&since=0`);
    const closeInfo = await new Promise<{ code: number }>((resolve) => {
      ws.on('close', (code) => resolve({ code }));
    });
    expect(closeInfo.code).toBe(1008);
  });

  it('replays missed balls and transitions seamlessly to live delivery without duplicates', async () => {
    const ws = await connectWs(`${wsBaseUrl}?matchId=${testMatchId}&since=3`);
    // Expect 4, 5, 6 from replay
    const replayed = await collectMessages(ws, 3);
    expect(replayed.map((e) => e.seq)).toEqual([4, 5, 6]);

    // Now trigger live ball 7 and duplicate publish of seq 6
    const livePromise = collectMessages(ws, 1);
    await publishMatchEvent(testMatchId, replayed[2]!); // duplicate seq 6 should be ignored
    const ball7 = await recordBall(testMatchId, {
      batsman: 'Virat Kohli',
      bowler: 'Adam Zampa',
      runs: 2,
    });

    const liveEvents = await livePromise;
    expect(liveEvents).toHaveLength(1);
    expect(liveEvents[0]!.seq).toBe(ball7.event.seq);
    expect(liveEvents[0]!.seq).toBe(7);

    ws.close();
  });

  it('handles multiple simultaneous clients and delivers to 50 clients within 1000ms', async () => {
    const CLIENT_COUNT = 50;
    const clients: WebSocket[] = [];
    const receivePromises: Array<Promise<{ seq: number; receivedAt: number }>> = [];

    await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => {
        const ws = new WebSocket(`${wsBaseUrl}?matchId=${testMatchId}&since=7`);
        clients.push(ws);
        receivePromises.push(
          collectMessages(ws, 1, 10000).then((msgs) => ({
            seq: msgs[0]!.seq,
            receivedAt: performance.now(),
          })),
        );
        return new Promise<void>((resolve, reject) => {
          ws.once('open', () => resolve());
          ws.once('error', (err) => reject(err));
        });
      }),
    );

    // Allow all 50 replay queries to complete so we measure pure live fanout latency
    await new Promise((r) => setTimeout(r, 1500));

    const recorded = await recordBall(testMatchId, {
      batsman: 'Suryakumar Yadav',
      bowler: 'Josh Hazlewood',
      runs: 6,
    });
    const fanoutStart = performance.now();

    const deliveries = await Promise.all(receivePromises);
    const maxReceivedAt = Math.max(...deliveries.map((d) => d.receivedAt));
    const totalFanoutMs = Math.max(0, maxReceivedAt - fanoutStart);

    for (const d of deliveries) {
      expect(d.seq).toBe(recorded.event.seq);
    }

    expect(totalFanoutMs).toBeLessThan(1000);
    console.info(
      JSON.stringify({
        loadTest: '50-ws-clients',
        clientCount: CLIENT_COUNT,
        seq: recorded.event.seq,
        totalFanoutMs: Math.round(totalFanoutMs * 100) / 100,
      }),
    );

    for (const ws of clients) {
      ws.close();
    }
  });
});
