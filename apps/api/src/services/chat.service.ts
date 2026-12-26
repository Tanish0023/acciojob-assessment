import { ModerationStatus } from '@prisma/client';
import type { ChatMessageDTO } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { AppError, NotFoundError } from '../lib/errors';
import { checkChatRateLimit, publishMatchEvent } from '../lib/redis';
import { moderationService } from '../modules/ai/moderation.service';

const CHAT_RATE_LIMIT_MAX = 5;
const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export async function postChatMessage(
  matchId: string,
  userId: string,
  text: string,
): Promise<ChatMessageDTO> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  // Distributed atomic Redis rate limiting (5 messages / 10s / user / match)
  const rate = await checkChatRateLimit(
    matchId,
    userId,
    CHAT_RATE_LIMIT_MAX,
    CHAT_RATE_LIMIT_WINDOW_MS,
  );

  if (!rate.allowed) {
    throw new AppError(
      429,
      'RATE_LIMIT_EXCEEDED',
      `Rate limit exceeded. Maximum ${CHAT_RATE_LIMIT_MAX} messages per 10 seconds.`,
      { retryAfterMs: rate.ttlMs },
    );
  }

  // AI Moderation before persisting
  const decision = await moderationService.moderateMessage(text);
  if (!decision.allowed) {
    throw new AppError(422, 'MODERATION_REJECTED', decision.reason, {
      category: decision.category,
    });
  }

  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId,
      text,
      moderationStatus: ModerationStatus.APPROVED,
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  const dto: ChatMessageDTO = {
    id: created.id,
    user: {
      id: created.user.id,
      name: created.user.name,
    },
    text: created.text,
    createdAt: created.createdAt.toISOString(),
  };

  await publishMatchEvent(matchId, {
    type: 'chat_message',
    matchId,
    message: dto,
  });

  return dto;
}

export async function getChatHistory(matchId: string, limit = 50): Promise<ChatMessageDTO[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      moderationStatus: ModerationStatus.APPROVED,
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  return rows.reverse().map((r) => ({
    id: r.id,
    user: {
      id: r.user.id,
      name: r.user.name,
    },
    text: r.text,
    createdAt: r.createdAt.toISOString(),
  }));
}
