import { getEnv } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { createApp } from './app';

async function start(): Promise<void> {
  const env = getEnv();
  const app = createApp();

  await prisma.$connect();
  logger.info('Connected to PostgreSQL database');

  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, 'Krikbuzz Live API listening');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down API server');
    server.close(async () => {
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
