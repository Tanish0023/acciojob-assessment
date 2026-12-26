import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { closeRedisPubSub, initRedisPubSub } from './lib/redis';
import { closeCommentaryQueue, startCommentaryWorker } from './queues/commentary.queue';

async function startWorker(): Promise<void> {
  await prisma.$connect();
  await initRedisPubSub();
  startCommentaryWorker();
  logger.info('Standalone commentary worker running');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down standalone worker');
    await closeCommentaryQueue();
    await closeRedisPubSub();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

startWorker().catch((error) => {
  logger.fatal(
    { err: error instanceof Error ? error.message : String(error) },
    'Failed to start commentary worker',
  );
  process.exit(1);
});
