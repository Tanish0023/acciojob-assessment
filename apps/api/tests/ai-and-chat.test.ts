import http from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import WebSocket from 'ws';
import { MatchStatus, UserRole } from '@prisma/client';
import type { WsServerMessage } from '@krikbuzz/shared';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { closeRedisPubSub, initRedisPubSub } from '../src/lib/redis';
import { signAuthToken } from '../src/middleware/auth';
import { type AiProvider } from '../src/modules/ai/ai.service';
import { defaultAiService, commentaryService } from '../src/modules/ai/commentary.service';
import { geminiProvider } from '../src/modules/ai/gemini.provider';
import { recordBall } from '../src/services/scoring';
import { attachWebSocketServer } from '../src/ws/server';

describe('Phase 4: AI Commentary, Ask the Match, Fan Chat, Moderation & Rate Limiting', () => {
  const ts = Date.now();
  const matchId = `ai_match_${ts}`;
  const emptyMatchId = `ai_empty_${ts}`;
  const app = createApp();

  let httpServer: http.Server;
  let wsHandle: { close: () => Promise<void> };
  let baseUrl = '';
  let wsBaseUrl = '';

  let fanId = '';
  let fan2Id = '';
  let fanToken = '';
  let fan2Token = '';

  const generateTextMock = vi.fn();
  const generateStructuredMock = vi.fn();

  const mockProvider: AiProvider = {
    name: 'mock-gemini',
    isConfigured: () => true,
    generateText: generateTextMock,
    generateStructured: generateStructuredMock,
  };

  beforeAll(async () => {
    await prisma.$connect();
    await initRedisPubSub();
    defaultAiService.setProvider(mockProvider);

    const hash = await bcrypt.hash('TestPass123!', 8);
    const [u1, u2] = await Promise.all([
      prisma.user.create({
        data: { name: 'Chat Fan One', email: `chat1_${ts}@example.com`, passwordHash: hash, role: UserRole.FAN },
      }),
      prisma.user.create({
        data: { name: 'Chat Fan Two', email: `chat2_${ts}@example.com`, passwordHash: hash, role: UserRole.FAN },
      }),
    ]);

    fanId = u1.id;
    fan2Id = u2.id;
    fanToken = signAuthToken({ sub: u1.id, email: u1.email, role: 'FAN' });
    fan2Token = signAuthToken({ sub: u2.id, email: u2.email, role: 'FAN' });

    await prisma.match.create({
      data: {
        id: matchId,
        name: 'Test Match — AI & Chat',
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

    await prisma.match.create({
      data: {
        id: emptyMatchId,
        name: 'Test Match — Empty',
        status: MatchStatus.UPCOMING,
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
    defaultAiService.setProvider(geminiProvider);
    await wsHandle.close();
    await closeRedisPubSub();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.match.deleteMany({ where: { id: { in: [matchId, emptyMatchId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [fanId, fan2Id] } } });
    await prisma.$disconnect();
  });

  beforeEach(() => {
    generateTextMock.mockReset();
    generateStructuredMock.mockReset();
  });

  describe('Asynchronous Ball Commentary', () => {
    it('generates, persists, and prevents duplicate commentary for the same ball', async () => {
      const recorded = await recordBall(matchId, {
        batsman: 'Virat Kohli',
        bowler: 'Mitchell Starc',
        runs: 4,
      });

      generateTextMock.mockResolvedValueOnce({
        text: 'Virat Kohli drives Mitchell Starc cleanly for four runs.',
        usage: { totalTokens: 25 },
      });

      const first = await commentaryService.processBallCommentary({
        matchId,
        ballId: recorded.event.ball.id,
        seq: recorded.event.seq,
        delivery: recorded.event.ball,
      });

      expect(first.status).toBe('COMPLETED');
      expect(first.text).toBe('Virat Kohli drives Mitchell Starc cleanly for four runs.');
      expect(generateTextMock).toHaveBeenCalledTimes(1);

      const stored = await prisma.commentary.findUnique({
        where: { ballId: recorded.event.ball.id },
      });
      expect(stored?.status).toBe('COMPLETED');

      // Duplicate job / retry should NOT call AI again
      const second = await commentaryService.processBallCommentary({
        matchId,
        ballId: recorded.event.ball.id,
        seq: recorded.event.seq,
        delivery: recorded.event.ball,
      });

      expect(second.id).toBe(first.id);
      expect(generateTextMock).toHaveBeenCalledTimes(1);
    });

    it('supports retry and marks FAILED on exhausted AI provider failure without throwing', async () => {
      const recorded = await recordBall(matchId, {
        batsman: 'Rohit Sharma',
        bowler: 'Pat Cummins',
        runs: 6,
      });

      // Attempt 1 fails -> throws so BullMQ can retry
      generateTextMock.mockRejectedValueOnce(new Error('Gemini 503'));
      await expect(
        commentaryService.processBallCommentary(
          {
            matchId,
            ballId: recorded.event.ball.id,
            seq: recorded.event.seq,
            delivery: recorded.event.ball,
          },
          { isFinalAttempt: false },
        ),
      ).rejects.toThrow('Gemini 503');

      // Final attempt fails -> persists FAILED status gracefully
      generateTextMock.mockRejectedValueOnce(new Error('Gemini 503'));
      const failedResult = await commentaryService.processBallCommentary(
        {
          matchId,
          ballId: recorded.event.ball.id,
          seq: recorded.event.seq,
          delivery: recorded.event.ball,
        },
        { isFinalAttempt: true },
      );

      expect(failedResult.status).toBe('FAILED');
    });
  });

  describe('Ask the Match', () => {
    it('answers top scorer and run rate from database, and rejects hallucinated AI numbers', async () => {
      // Currently in matchId: Virat Kohli has 4, Rohit Sharma has 6 -> Rohit Sharma is top scorer (6)
      generateTextMock.mockResolvedValueOnce({
        text: 'Rohit Sharma is currently the top scorer with 6 runs.',
      });

      const topRes = await request(baseUrl)
        .post(`/api/matches/${matchId}/ask`)
        .send({ question: 'Who is the top scorer?' });
      expect(topRes.status).toBe(200);
      expect(topRes.body.answer).toContain('Rohit Sharma');
      expect(topRes.body.answer).toContain('6');

      // AI hallucinates wrong number (999) -> grounded verification falls back to deterministic DB answer!
      generateTextMock.mockResolvedValueOnce({
        text: 'Rohit Sharma has scored 999 runs!',
      });

      const protectedRes = await request(baseUrl)
        .post(`/api/matches/${matchId}/ask`)
        .send({ question: 'Who is the top scorer?' });
      expect(protectedRes.status).toBe(200);
      expect(protectedRes.body.answer).toBe('Rohit Sharma is currently the top scorer with 6 runs.');

      // Run rate query (10 runs in 2 legal balls = 30.00)
      generateTextMock.mockResolvedValueOnce({
        text: 'The current run rate for India is 30.00 runs per over.',
      });
      const rrRes = await request(baseUrl)
        .post(`/api/matches/${matchId}/ask`)
        .send({ question: 'What is the current run rate?' });
      expect(rrRes.status).toBe(200);
      expect(rrRes.body.answer).toContain('30.00');
    });

    it('refuses unsupported questions and handles empty match data', async () => {
      const unsupported = await request(baseUrl)
        .post(`/api/matches/${matchId}/ask`)
        .send({ question: 'Who will win the World Cup next year?' });
      expect(unsupported.status).toBe(200);
      expect(unsupported.body.answer).toBe("I don't have enough match data to answer that.");

      const emptyRes = await request(baseUrl)
        .post(`/api/matches/${emptyMatchId}/ask`)
        .send({ question: 'Who is the top scorer?' });
      expect(emptyRes.status).toBe(200);
      expect(emptyRes.body.answer).toBe("I don't have enough match data to answer that.");
    });
  });

  describe('Fan Chat, AI Moderation & Redis Rate Limiting', () => {
    it('blocks abusive messages with HTTP 422', async () => {
      generateStructuredMock.mockResolvedValueOnce({
        data: {
          allowed: false,
          category: 'EXPLICIT_ABUSE',
          reason: 'Message contains explicit abuse',
        },
      });

      const res = await request(baseUrl)
        .post(`/api/matches/${matchId}/chat`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: 'You are an awful abusive message' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('MODERATION_REJECTED');
    });

    it('persists valid chat message, broadcasts via WebSocket, and enforces 5 msgs / 10s Redis rate limit', async () => {
      const ws = new WebSocket(`${wsBaseUrl}?matchId=${matchId}&since=1000`);
      const chatEvents: WsServerMessage[] = [];
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as WsServerMessage;
        if (msg.type === 'chat_message') {
          chatEvents.push(msg);
        }
      });
      await new Promise((r) => setTimeout(r, 100));

      generateStructuredMock.mockResolvedValue({
        data: {
          allowed: true,
          category: 'NONE',
          reason: 'Safe sports cheer',
        },
      });

      // Fan 2 sends 5 valid messages (1 was not sent by fan2 yet; fan1 sent 1 blocked message above)
      for (let i = 1; i <= 5; i++) {
        const res = await request(baseUrl)
          .post(`/api/matches/${matchId}/chat`)
          .set('Authorization', `Bearer ${fan2Token}`)
          .send({ text: `Great shot #${i}!` });
        expect(res.status).toBe(201);
        expect(res.body.message.text).toBe(`Great shot #${i}!`);
      }

      // 6th message within 10s window must return 429
      const limited = await request(baseUrl)
        .post(`/api/matches/${matchId}/chat`)
        .set('Authorization', `Bearer ${fan2Token}`)
        .send({ text: 'Message #6 should be rate limited' });
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

      await new Promise((r) => setTimeout(r, 200));
      ws.close();

      expect(chatEvents.length).toBe(5);
      expect(chatEvents[0]?.type).toBe('chat_message');
    });
  });
});
