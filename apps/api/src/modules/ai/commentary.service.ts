import { CommentaryStatus } from '@prisma/client';
import type { CommentaryDTO } from '@krikbuzz/shared';
import { prisma } from '../../lib/prisma';
import { logger } from '../../lib/logger';
import { publishMatchEvent } from '../../lib/redis';
import { AiService } from './ai.service';
import { geminiProvider } from './gemini.provider';
import {
  buildCommentaryPrompt,
  buildFallbackCommentary,
  type BallCommentaryInput,
} from './prompts/commentary.prompt';

export interface CommentaryJobData {
  matchId: string;
  ballId: string;
  seq: number;
  delivery: BallCommentaryInput;
}

export class CommentaryService {
  private readonly aiService: AiService;

  constructor(aiService: AiService) {
    this.aiService = aiService;
  }

  public async ensurePendingRecord(ballId: string): Promise<boolean> {
    const ball = await prisma.ball.findUnique({
      where: { id: ballId },
      select: { id: true },
    });
    if (!ball) {
      return false;
    }

    await prisma.commentary.createMany({
      data: [
        {
          ballId,
          text: '',
          status: CommentaryStatus.PENDING,
        },
      ],
      skipDuplicates: true,
    });
    return true;
  }

  public async processBallCommentary(
    job: CommentaryJobData,
    options: { isFinalAttempt?: boolean } = {},
  ): Promise<CommentaryDTO | null> {
    const existing = await prisma.commentary.findUnique({
      where: { ballId: job.ballId },
    });

    // Idempotency: never regenerate commentary if already COMPLETED
    if (existing && existing.status === CommentaryStatus.COMPLETED) {
      return {
        id: existing.id,
        ballId: existing.ballId,
        seq: job.seq,
        text: existing.text,
        status: existing.status,
        createdAt: existing.createdAt.toISOString(),
      };
    }

    const ballExists = await this.ensurePendingRecord(job.ballId);
    if (!ballExists) {
      logger.debug({ ballId: job.ballId, seq: job.seq }, 'Skipping commentary for deleted ball');
      return null;
    }

    let commentaryText: string;
    let finalStatus: CommentaryStatus = CommentaryStatus.COMPLETED;

    if (this.aiService.isConfigured()) {
      try {
        const prompt = buildCommentaryPrompt(job.delivery);
        const aiResult = await this.aiService.generateText(prompt, {
          operation: 'ball_commentary',
          maxRetries: 0, // BullMQ handles retries with backoff
        });
        commentaryText = aiResult.text.replace(/\s+/g, ' ').trim();
      } catch (err) {
        if (!options.isFinalAttempt) {
          throw err;
        }
        logger.error(
          {
            ballId: job.ballId,
            seq: job.seq,
            err: err instanceof Error ? err.message : String(err),
          },
          'AI commentary exhausted retries; marking FAILED',
        );
        commentaryText = buildFallbackCommentary(job.delivery);
        finalStatus = CommentaryStatus.FAILED;
      }
    } else {
      commentaryText = buildFallbackCommentary(job.delivery);
      finalStatus = CommentaryStatus.COMPLETED;
    }

    const updated = await prisma.commentary.update({
      where: { ballId: job.ballId },
      data: {
        text: commentaryText,
        status: finalStatus,
      },
    });

    const dto: CommentaryDTO = {
      id: updated.id,
      ballId: updated.ballId,
      seq: job.seq,
      text: updated.text,
      status: updated.status,
      createdAt: updated.createdAt.toISOString(),
    };

    await publishMatchEvent(job.matchId, {
      type: 'commentary_updated',
      matchId: job.matchId,
      commentary: dto,
    });

    return dto;
  }
}

export const defaultAiService = new AiService(geminiProvider);
export const commentaryService = new CommentaryService(defaultAiService);
