import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { closeRedisPubSub, initRedisPubSub } from './lib/redis';
import { initCommentaryQueue } from './queues/commentary.queue';
import { demoSimulator } from './services/simulator';

async function startSimulator(): Promise<void> {
  await prisma.$connect();
  await initRedisPubSub();
  initCommentaryQueue();
  demoSimulator.start();
  logger.info('Standalone ball simulator running');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down standalone simulator');
    await demoSimulator.stop();
    await closeRedisPubSub();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

startSimulator().catch((error) => {
  logger.fatal(
    { err: error instanceof Error ? error.message : String(error) },
    'Failed to start ball simulator',
  );
  process.exit(1);
});
