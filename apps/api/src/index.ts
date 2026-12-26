import http from 'http';
import { getEnv } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { closeRedisPubSub, initRedisPubSub } from './lib/redis';
import { createApp } from './app';
import { attachWebSocketServer } from './ws/server';
import { demoSimulator } from './services/simulator';
import {
  closeCommentaryQueue,
  initCommentaryQueue,
  startCommentaryWorker,
} from './queues/commentary.queue';

async function start(): Promise<void> {
  const env = getEnv();
  const app = createApp();
  const httpServer = http.createServer(app);

  await prisma.$connect();
  logger.info('Connected to PostgreSQL database');

  await initRedisPubSub();
  initCommentaryQueue();
  if (process.env.DISABLE_WORKER !== 'true') {
    startCommentaryWorker();
  }

  const wsHandle = attachWebSocketServer(httpServer);

  await new Promise<void>((resolve) => {
    httpServer.listen(env.PORT, () => {
      logger.info({ port: env.PORT }, 'Krikbuzz Live API & WebSocket server listening');
      resolve();
    });
  });

  if (process.env.DISABLE_SIMULATOR !== 'true') {
    demoSimulator.start();
  }

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down API & WebSocket server');
    await demoSimulator.stop();
    await closeCommentaryQueue();
    await wsHandle.close();
    await closeRedisPubSub();
    httpServer.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch((error) => {
  logger.fatal(
    { err: error instanceof Error ? { message: error.message, stack: error.stack } : error },
    'Failed to start API server',
  );
  process.exit(1);
});
