import { Queue, Worker, type Job } from 'bullmq';
import { getEnv } from '../config/env';
import { logger } from '../lib/logger';
import { commentaryService, type CommentaryJobData } from '../modules/ai/commentary.service';

const COMMENTARY_QUEUE_NAME = 'ball-commentary';

let commentaryQueue: Queue<CommentaryJobData> | null = null;
let commentaryWorker: Worker<CommentaryJobData> | null = null;

function getRedisConnectionOptions() {
  const url = new URL(getEnv().REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: url.password || undefined,
    username: url.username || undefined,
    maxRetriesPerRequest: null,
  };
}

export function initCommentaryQueue(): Queue<CommentaryJobData> {
  if (commentaryQueue) {
    return commentaryQueue;
  }

  commentaryQueue = new Queue<CommentaryJobData>(COMMENTARY_QUEUE_NAME, {
    connection: getRedisConnectionOptions(),
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 1000,
      },
      removeOnComplete: 500,
      removeOnFail: 200,
    },
  });

  commentaryQueue.on('error', (err) => {
    logger.warn({ err: err.message }, 'commentary_queue_error');
  });

  return commentaryQueue;
}

export function startCommentaryWorker(): Worker<CommentaryJobData> {
  if (commentaryWorker) {
    return commentaryWorker;
  }

  commentaryWorker = new Worker<CommentaryJobData>(
    COMMENTARY_QUEUE_NAME,
    async (job: Job<CommentaryJobData>) => {
      const maxAttempts = job.opts.attempts ?? 3;
      const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;
      await commentaryService.processBallCommentary(job.data, { isFinalAttempt });
    },
    {
      connection: getRedisConnectionOptions(),
      concurrency: 4,
    },
  );

  commentaryWorker.on('failed', (job, err) => {
    logger.warn(
      {
        jobId: job?.id,
        ballId: job?.data?.ballId,
        attemptsMade: job?.attemptsMade,
        err: err.message,
      },
      'commentary_worker_job_failed',
    );
  });

  commentaryWorker.on('error', (err) => {
    logger.warn({ err: err.message }, 'commentary_worker_error');
  });

  logger.info('BullMQ ball commentary worker started');
  return commentaryWorker;
}

export async function enqueueBallCommentary(data: CommentaryJobData): Promise<void> {
  const queue = initCommentaryQueue();
  await commentaryService.ensurePendingRecord(data.ballId);
  await queue.add('generate-commentary', data, {
    jobId: `commentary-${data.ballId}`,
  });
}

export async function closeCommentaryQueue(): Promise<void> {
  await Promise.allSettled([
    commentaryWorker ? commentaryWorker.close() : Promise.resolve(),
    commentaryQueue ? commentaryQueue.close() : Promise.resolve(),
  ]);
  commentaryWorker = null;
  commentaryQueue = null;
}

export async function getCommentaryQueueDepth(): Promise<number> {
  if (!commentaryQueue) {
    return 0;
  }
  const counts = await commentaryQueue.getJobCounts('waiting', 'active', 'delayed');
  return (counts.waiting ?? 0) + (counts.active ?? 0) + (counts.delayed ?? 0);
}
