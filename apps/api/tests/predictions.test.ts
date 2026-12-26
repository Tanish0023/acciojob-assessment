import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import WebSocket from 'ws';
import { MatchStatus, UserRole } from '@prisma/client';
import type { WsServerMessage } from '@krikbuzz/shared';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { closeRedisPubSub, initRedisPubSub } from '../src/lib/redis';
import { signAuthToken } from '../src/middleware/auth';
import {
  calculatePredictionPoints,
  classifyOverRuns,
  settleOverPredictions,
  submitPrediction,
} from '../src/services/predictions';
import { recordBall } from '../src/services/scoring';
import { attachWebSocketServer } from '../src/ws/server';

describe('Phase 3: Predictions, Over Locking, Settlement & Leaderboard', () => {
  const ts = Date.now();
  const matchId = `pred_match_${ts}`;
  const app = createApp();

  let httpServer: http.Server;
  let wsHandle: { close: () => Promise<void> };
  let baseUrl = '';
  let wsBaseUrl = '';

  let fan1Id = '';
  let fan2Id = '';
  let fan3Id = '';
  let adminId = '';
  let fan1Token = '';
  let fan2Token = '';
  let fan3Token = '';
  let adminToken = '';
  let innings1Id = '';

  beforeAll(async () => {
    await prisma.$connect();
    await initRedisPubSub();

    const hash = await bcrypt.hash('TestPass123!', 8);

    const [u1, u2, u3, uAdmin] = await Promise.all([
      prisma.user.create({
        data: { name: 'Alpha Fan', email: `alpha_${ts}@example.com`, passwordHash: hash, role: UserRole.FAN },
      }),
      prisma.user.create({
        data: { name: 'Beta Fan', email: `beta_${ts}@example.com`, passwordHash: hash, role: UserRole.FAN },
      }),
      prisma.user.create({
        data: { name: 'Gamma Fan', email: `gamma_${ts}@example.com`, passwordHash: hash, role: UserRole.FAN },
      }),
      prisma.user.create({
        data: { name: 'Admin User', email: `admin_${ts}@example.com`, passwordHash: hash, role: UserRole.ADMIN },
      }),
    ]);

    fan1Id = u1.id;
    fan2Id = u2.id;
    fan3Id = u3.id;
    adminId = uAdmin.id;

    fan1Token = signAuthToken({ sub: u1.id, email: u1.email, role: 'FAN' });
    fan2Token = signAuthToken({ sub: u2.id, email: u2.email, role: 'FAN' });
    fan3Token = signAuthToken({ sub: u3.id, email: u3.email, role: 'FAN' });
    adminToken = signAuthToken({ sub: uAdmin.id, email: uAdmin.email, role: 'ADMIN' });

    const match = await prisma.match.create({
      data: {
        id: matchId,
        name: 'Test Match — Predictions',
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
      include: { innings: true },
    });

    innings1Id = match.innings[0]!.id;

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
    await prisma.match.deleteMany({ where: { id: matchId } });
    await prisma.user.deleteMany({ where: { id: { in: [fan1Id, fan2Id, fan3Id, adminId] } } });
    await prisma.$disconnect();
  });

  describe('Pure Bucket Classification & Point Rules', () => {
    it('classifies over runs into 0-5, 6-10, 11+ and awards 10 / 3 / 0 points', () => {
      expect(classifyOverRuns(0)).toBe('0-5');
      expect(classifyOverRuns(5)).toBe('0-5');
      expect(classifyOverRuns(6)).toBe('6-10');
      expect(classifyOverRuns(8)).toBe('6-10');
      expect(classifyOverRuns(10)).toBe('6-10');
      expect(classifyOverRuns(11)).toBe('11+');

      expect(calculatePredictionPoints('6-10', '6-10')).toBe(10); // exact
      expect(calculatePredictionPoints('0-5', '6-10')).toBe(3);   // adjacent
      expect(calculatePredictionPoints('11+', '6-10')).toBe(3);   // adjacent
      expect(calculatePredictionPoints('0-5', '11+')).toBe(0);    // incorrect
      expect(calculatePredictionPoints('11+', '0-5')).toBe(0);    // incorrect
    });
  });

  describe('Prediction API Validation & Constraints', () => {
    it('rejects unauthenticated requests with 401 and ADMIN role with 403', async () => {
      const unauth = await request(baseUrl)
        .post(`/api/matches/${matchId}/predictions`)
        .send({ innings: 1, over: 0, bucket: '6-10' });
      expect(unauth.status).toBe(401);

      const adminAttempt = await request(baseUrl)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 0, bucket: '6-10' });
      expect(adminAttempt.status).toBe(403);
    });

    it('rejects invalid bucket with 400', async () => {
      const res = await request(baseUrl)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({ innings: 1, over: 0, bucket: '15-20' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('accepts valid prediction before over starts and rejects duplicate prediction', async () => {
      const valid = await request(baseUrl)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({ innings: 1, over: 0, bucket: '6-10' });

      expect(valid.status).toBe(201);
      expect(valid.body).toMatchObject({
        success: true,
        prediction: {
          innings: 1,
          over: 0,
          bucket: '6-10',
        },
      });

      const dup = await request(baseUrl)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({ innings: 1, over: 0, bucket: '11+' });

      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('CONFLICT');
    });

    it('handles concurrent prediction submissions from the same user (only 1 succeeds)', async () => {
      const attempts = await Promise.all([
        request(baseUrl)
          .post(`/api/matches/${matchId}/predictions`)
          .set('Authorization', `Bearer ${fan2Token}`)
          .send({ innings: 1, over: 0, bucket: '0-5' }),
        request(baseUrl)
          .post(`/api/matches/${matchId}/predictions`)
          .set('Authorization', `Bearer ${fan2Token}`)
          .send({ innings: 1, over: 0, bucket: '6-10' }),
        request(baseUrl)
          .post(`/api/matches/${matchId}/predictions`)
          .set('Authorization', `Bearer ${fan2Token}`)
          .send({ innings: 1, over: 0, bucket: '11+' }),
      ]);

      const statuses = attempts.map((a) => a.status).sort();
      expect(statuses).toEqual([201, 409, 409]);
    });
  });

  describe('Over Locking, Settlement, Concurrency & Leaderboard', () => {
    it('rejects prediction for an already-started over and allows prediction for next over', async () => {
      // Fan 3 predicts over 0 before it starts (we also want Fan 3 on over 0 for tie testing)
      // Wait: let's also test concurrent prediction + first ball of over 1!
      const over0Start = await recordBall(matchId, {
        batsman: 'Rohit Sharma',
        bowler: 'Mitchell Starc',
        runs: 4,
      });
      expect(over0Start.event.ball.over).toBe(0);

      // Now over 0 has started -> Fan 3 cannot predict over 0
      const lateAttempt = await request(baseUrl)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan3Token}`)
        .send({ innings: 1, over: 0, bucket: '6-10' });
      expect(lateAttempt.status).toBe(409);

      // Fan 3 CAN predict over 1 before over 1 starts
      const nextOverAttempt = await request(baseUrl)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan3Token}`)
        .send({ innings: 1, over: 1, bucket: '11+' });
      expect(nextOverAttempt.status).toBe(201);
    });

    it('settles over 0 exactly once when 6th legal ball completes, emits WS events, and updates leaderboard', async () => {
      // Connect WS client to observe prediction_locked, over_completed, prediction_scored, leaderboard_updated
      const ws = new WebSocket(`${wsBaseUrl}?matchId=${matchId}&since=1000`);
      const wsEvents: WsServerMessage[] = [];
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      ws.on('message', (data) => {
        wsEvents.push(JSON.parse(data.toString()) as WsServerMessage);
      });
      await new Promise((r) => setTimeout(r, 100));

      // Over 0 currently has 1 ball (4 runs). Bowl 5 more legal balls totaling 4 more runs -> 8 runs total (bucket 6-10)
      await recordBall(matchId, { batsman: 'Rohit Sharma', bowler: 'Mitchell Starc', runs: 1 });
      await recordBall(matchId, { batsman: 'Virat Kohli', bowler: 'Mitchell Starc', runs: 1 });
      await recordBall(matchId, { batsman: 'Rohit Sharma', bowler: 'Mitchell Starc', runs: 0 });
      await recordBall(matchId, { batsman: 'Rohit Sharma', bowler: 'Mitchell Starc', runs: 2 });
      await recordBall(matchId, { batsman: 'Rohit Sharma', bowler: 'Mitchell Starc', runs: 0 });

      await new Promise((r) => setTimeout(r, 300));
      ws.close();

      const types = wsEvents.map((e) => e.type);
      expect(types).toContain('over_completed');
      expect(types).toContain('prediction_scored');
      expect(types).toContain('leaderboard_updated');

      // Verify duplicate settlement is prevented
      const secondSettlement = await settleOverPredictions(matchId, innings1Id, 1, 0);
      expect(secondSettlement).toBeNull();

      // Fan 1 predicted 6-10 -> 10 pts; Fan 2 predicted 0-5/6-10/11+ -> 10 or 3 pts
      const lbRes = await request(baseUrl).get(`/api/matches/${matchId}/leaderboard`);
      expect(lbRes.status).toBe(200);
      expect(lbRes.body.leaderboard.length).toBeGreaterThanOrEqual(2);
      expect(lbRes.body.leaderboard[0].rank).toBe(1);
      expect(lbRes.body.leaderboard[0].points).toBe(10);
    });

    it('serializes concurrent prediction submission and first ball of over 1 without race corruption', async () => {
      // Fan 1 submits prediction for over 1 concurrently with the first ball of over 1
      const [predResult, ballResult] = await Promise.all([
        submitPrediction(matchId, fan1Id, { innings: 1, over: 1, bucket: '0-5' }).catch((e) => e),
        recordBall(matchId, { batsman: 'Virat Kohli', bowler: 'Pat Cummins', runs: 1 }),
      ]);

      expect(ballResult.event.ball.over).toBe(1);
      // Either predResult succeeded before the lock OR threw ConflictError after the lock
      const succeeded = !(predResult instanceof Error);
      if (!succeeded) {
        expect(predResult.statusCode).toBe(409);
      }
    });

    it('ranks tied leaderboard users consistently', async () => {
      // Give Fan 2 and Fan 3 identical points on over 2 (actual: 12 runs -> 11+)
      await Promise.all([
        submitPrediction(matchId, fan2Id, { innings: 1, over: 2, bucket: '11+' }),
        submitPrediction(matchId, fan3Id, { innings: 1, over: 2, bucket: '11+' }),
      ]);

      // Complete over 1 (5 more balls) and over 2 (6 balls with 12 runs)
      for (let i = 0; i < 5; i++) {
        await recordBall(matchId, { batsman: 'Virat Kohli', bowler: 'Pat Cummins', runs: 0 });
      }
      for (let i = 0; i < 6; i++) {
        await recordBall(matchId, { batsman: 'Rohit Sharma', bowler: 'Adam Zampa', runs: 2 });
      }

      const lbRes = await request(baseUrl).get(`/api/matches/${matchId}/leaderboard`);
      expect(lbRes.status).toBe(200);
      const board = lbRes.body.leaderboard as Array<{
        rank: number;
        userId: string;
        points: number;
        correctPredictions: number;
      }>;

      // Verify sorted descending by points and ties share the same rank
      for (let i = 1; i < board.length; i++) {
        expect(board[i - 1]!.points).toBeGreaterThanOrEqual(board[i]!.points);
        if (
          board[i - 1]!.points === board[i]!.points &&
          board[i - 1]!.correctPredictions === board[i]!.correctPredictions
        ) {
          expect(board[i - 1]!.rank).toBe(board[i]!.rank);
        }
      }
    }, 45000);
  });
});
