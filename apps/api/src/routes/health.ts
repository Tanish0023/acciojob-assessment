import { Router } from 'express';
import type { HealthResponse } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { isRedisReady } from '../lib/redis';
import { metrics } from '../lib/metrics';
import { getCommentaryQueueDepth } from '../queues/commentary.queue';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  const payload: HealthResponse = { status: 'ok' };
  res.status(200).json(payload);
});

healthRouter.get('/ready', async (_req, res) => {
  let dbOk = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    metrics.incDbError();
  }

  const redisOk = isRedisReady();
  const queueDepth = await getCommentaryQueueDepth().catch(() => -1);
  const statusCode = dbOk ? 200 : 503;

  res.status(statusCode).json({
    status: dbOk ? 'ready' : 'degraded',
    checks: {
      database: dbOk ? 'up' : 'down',
      redis: redisOk ? 'up' : 'down',
    },
    metrics: {
      ...metrics.snapshot(),
      commentaryQueueDepth: queueDepth,
    },
  });
});
