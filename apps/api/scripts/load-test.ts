import http from 'http';
import WebSocket from 'ws';
import { MatchStatus } from '@prisma/client';
import type { WsBallEvent, WsServerMessage } from '@krikbuzz/shared';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { closeRedisPubSub, initRedisPubSub, publishMatchEvent } from '../src/lib/redis';
import { closeCommentaryQueue } from '../src/queues/commentary.queue';
import { recordBall } from '../src/services/scoring';
import { attachWebSocketServer } from '../src/ws/server';

interface ClientTracker {
  ws: WebSocket;
  received: WsBallEvent[];
  duplicates: number;
  outOfOrder: number;
  lastSeq: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx]!;
}

async function openClient(
  wsBaseUrl: string,
  matchId: string,
  since: number,
  onBall?: (event: WsBallEvent, receivedAt: number) => void,
): Promise<ClientTracker> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}?matchId=${matchId}&since=${since}`);
    const tracker: ClientTracker = {
      ws,
      received: [],
      duplicates: 0,
      outOfOrder: 0,
      lastSeq: since,
    };

    ws.on('message', (raw) => {
      const now = performance.now();
      const msg = JSON.parse(raw.toString()) as WsServerMessage;
      if (msg.type !== 'ball') return;

      if (msg.seq <= tracker.lastSeq) {
        if (tracker.received.some((e) => e.seq === msg.seq)) {
          tracker.duplicates += 1;
        } else {
          tracker.outOfOrder += 1;
        }
        return;
      }

      tracker.lastSeq = msg.seq;
      tracker.received.push(msg);
      onBall?.(msg, now);
    });

    ws.once('open', () => resolve(tracker));
    ws.once('error', reject);
  });
}

async function runLoadTest(): Promise<void> {
  const matchId = `loadtest_${Date.now()}`;
  const CLIENT_COUNT = 50;

  await prisma.$connect();
  await initRedisPubSub();

  await prisma.match.create({
    data: {
      id: matchId,
      name: 'Load Test Match',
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

  const app = createApp();
  const httpServer = http.createServer(app);
  const wsHandle = attachWebSocketServer(httpServer);

  const wsBaseUrl = await new Promise<string>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind load-test server');
      }
      resolve(`ws://127.0.0.1:${addr.port}/ws`);
    });
  });

  try {
    // --- Scenario A: 50 simultaneous clients receive next ball within 1s ---
    const latenciesA: number[] = [];
    let sendStartA = 0;
    let targetSeqA = 0;
    let resolveAllA: (() => void) | null = null;
    const allReceivedA = new Promise<void>((res) => {
      resolveAllA = res;
    });

    const clientsA = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () =>
        openClient(wsBaseUrl, matchId, 0, (ev, at) => {
          if (ev.seq === targetSeqA) {
            latenciesA.push(Math.max(0, at - sendStartA));
            if (latenciesA.length >= CLIENT_COUNT) {
              resolveAllA?.();
            }
          }
        }),
      ),
    );

    // Wait for all 50 replay handshakes to settle
    await new Promise((r) => setTimeout(r, 2500));

    const ball1 = await recordBall(
      matchId,
      {
        batsman: 'Virat Kohli',
        bowler: 'Mitchell Starc',
        runs: 4,
      },
      { publish: false },
    );
    targetSeqA = ball1.event.seq;
    sendStartA = performance.now();
    await publishMatchEvent(matchId, ball1.event);

    await Promise.race([
      allReceivedA,
      new Promise((_, rej) => setTimeout(() => rej(new Error('Scenario A timeout')), 5000)),
    ]);

    const sortedA = [...latenciesA].sort((a, b) => a - b);
    const avgA = sortedA.reduce((a, b) => a + b, 0) / sortedA.length;

    // --- Scenario B: Disconnect 20 clients, bowl 3 balls, reconnect with lastSeq ---
    const disconnected = clientsA.slice(0, 20);
    const staying = clientsA.slice(20);
    for (const c of disconnected) {
      c.ws.close();
    }
    await new Promise((r) => setTimeout(r, 200));

    for (let i = 0; i < 3; i++) {
      await recordBall(matchId, {
        batsman: 'Rohit Sharma',
        bowler: 'Pat Cummins',
        runs: i + 1,
      });
    }

    const reconnected = await Promise.all(
      disconnected.map((c) => openClient(wsBaseUrl, matchId, c.lastSeq)),
    );

    // Wait up to 8s for all 20 reconnected clients to receive all 3 replayed balls
    const replayDeadline = Date.now() + 8000;
    while (Date.now() < replayDeadline) {
      if (reconnected.every((c) => c.received.length >= 3)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    const missingReplay = reconnected.filter((c) => c.received.length !== 3).length;
    const dupReplay = reconnected.reduce((acc, c) => acc + c.duplicates, 0);
    const oooReplay = reconnected.reduce((acc, c) => acc + c.outOfOrder, 0);

    // --- Scenario C: Gradual ramp + simultaneous reconnect storm ---
    const stormClients: ClientTracker[] = [];
    for (let batch = 0; batch < 5; batch++) {
      const batchClients = await Promise.all(
        Array.from({ length: 10 }, () => openClient(wsBaseUrl, matchId, 2)),
      );
      stormClients.push(...batchClients);
    }
    await new Promise((r) => setTimeout(r, 1200));
    const ballFinal = await recordBall(matchId, {
      batsman: 'Suryakumar Yadav',
      bowler: 'Adam Zampa',
      runs: 6,
    });
    await new Promise((r) => setTimeout(r, 500));

    const stormMissing = stormClients.filter(
      (c) => !c.received.some((e) => e.seq === ballFinal.event.seq),
    ).length;
    const stormDup = stormClients.reduce((acc, c) => acc + c.duplicates, 0);
    const stormOoo = stormClients.reduce((acc, c) => acc + c.outOfOrder, 0);

    for (const c of [...staying, ...reconnected, ...stormClients]) {
      c.ws.close();
    }

    const report = {
      scenarioA: {
        clients: CLIENT_COUNT,
        delivered: latenciesA.length,
        avgLatencyMs: Number(avgA.toFixed(2)),
        p95LatencyMs: Number(percentile(sortedA, 95).toFixed(2)),
        p99LatencyMs: Number(percentile(sortedA, 99).toFixed(2)),
        maxLatencyMs: Number(Math.max(...sortedA).toFixed(2)),
        withinOneSecond: Math.max(...sortedA) < 1000,
      },
      scenarioB: {
        reconnectedClients: reconnected.length,
        expectedReplayedPerClient: 3,
        missingReplayClients: missingReplay,
        duplicates: dupReplay,
        outOfOrder: oooReplay,
      },
      scenarioC: {
        clients: stormClients.length,
        missingFinalBall: stormMissing,
        duplicates: stormDup,
        outOfOrder: stormOoo,
      },
    };

    console.log(JSON.stringify(report, null, 2));

    if (!report.scenarioA.withinOneSecond || missingReplay > 0 || stormMissing > 0) {
      process.exitCode = 1;
    }
  } finally {
    await wsHandle.close();
    await closeCommentaryQueue();
    await closeRedisPubSub();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.match.deleteMany({ where: { id: matchId } });
    await prisma.$disconnect();
  }
}

runLoadTest().catch((err) => {
  console.error(err);
  process.exit(1);
});
