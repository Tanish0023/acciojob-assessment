import { Prisma } from '@prisma/client';
import {
  CreatePredictionSchema,
  type CreatePredictionInput,
  type LeaderboardEntry,
  type PredictionBucket,
  type PredictionDTO,
} from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { BadRequestError, ConflictError, NotFoundError } from '../lib/errors';
import { publishMatchEvent } from '../lib/redis';

const BUCKET_ORDER: Record<PredictionBucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function classifyOverRuns(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) {
    return '0-5';
  }
  if (totalRuns <= 10) {
    return '6-10';
  }
  return '11+';
}

export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): number {
  const diff = Math.abs(BUCKET_ORDER[predicted] - BUCKET_ORDER[actual]);
  if (diff === 0) {
    return 10;
  }
  if (diff === 1) {
    return 3;
  }
  return 0;
}

/**
 * Submits a fan's over-runs prediction inside a locked transaction on the Match row.
 * Serializing against `recordBall` via `FOR UPDATE` prevents race conditions between
 * prediction submission and the first delivery of an over.
 */
export async function submitPrediction(
  matchId: string,
  userId: string,
  rawInput: CreatePredictionInput,
): Promise<PredictionDTO> {
  const input = CreatePredictionSchema.parse(rawInput);

  try {
    return await prisma.$transaction(
      async (tx) => {
        const lockedMatches = await tx.$queryRaw<
          Array<{ id: string; current_innings: number; status: string }>
        >`
          SELECT id, current_innings, status::text AS status
          FROM matches
          WHERE id = ${matchId}
          FOR UPDATE
        `;

        const lockedMatch = lockedMatches[0];
        if (!lockedMatch) {
          throw new NotFoundError(`Match '${matchId}' not found`);
        }

        if (lockedMatch.status === 'COMPLETED') {
          throw new BadRequestError('Cannot submit predictions for a completed match');
        }

        if (input.innings < lockedMatch.current_innings) {
          throw new ConflictError(
            `Innings ${input.innings} has already completed; predictions are closed`,
          );
        }

        const targetInnings = await tx.innings.findUnique({
          where: {
            matchId_inningsNumber: {
              matchId,
              inningsNumber: input.innings,
            },
          },
          select: { id: true },
        });

        if (!targetInnings) {
          throw new NotFoundError(`Innings ${input.innings} not found for match '${matchId}'`);
        }

        // Check if any ball has already been bowled in or past the target over
        const overStateRows = await tx.$queryRaw<
          Array<{ over_started: boolean; legal_balls: number }>
        >`
          SELECT
            EXISTS(
              SELECT 1 FROM balls
              WHERE innings_id = ${targetInnings.id}
                AND over_number >= ${input.over}
            ) AS over_started,
            COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END), 0)::int AS legal_balls
          FROM balls
          WHERE innings_id = ${targetInnings.id}
        `;

        const overState = overStateRows[0];
        const currentOver = Math.floor(Number(overState?.legal_balls ?? 0) / 6);

        if (overState?.over_started || (input.innings === lockedMatch.current_innings && input.over < currentOver)) {
          throw new ConflictError(
            `Predictions for innings ${input.innings}, over ${input.over} are locked because the over has already started`,
          );
        }

        const existingPrediction = await tx.prediction.findUnique({
          where: {
            userId_matchId_innings_over: {
              userId,
              matchId,
              innings: input.innings,
              over: input.over,
            },
          },
          select: { id: true },
        });

        if (existingPrediction) {
          throw new ConflictError(
            `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`,
          );
        }

        const created = await tx.prediction.create({
          data: {
            userId,
            matchId,
            innings: input.innings,
            over: input.over,
            bucket: input.bucket,
            points: 0,
          },
        });

        return {
          id: created.id,
          innings: created.innings,
          over: created.over,
          bucket: created.bucket as PredictionBucket,
          points: created.points,
          scoredAt: created.scoredAt ? created.scoredAt.toISOString() : null,
          createdAt: created.createdAt.toISOString(),
        };
      },
      {
        maxWait: 15000,
        timeout: 15000,
      },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError(
        `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`,
      );
    }
    throw error;
  }
}

export interface SettledOverResult {
  matchId: string;
  innings: number;
  over: number;
  totalRuns: number;
  actualBucket: PredictionBucket;
  scoredPredictions: Array<{
    userId: string;
    bucket: PredictionBucket;
    points: number;
  }>;
}

/**
 * Settles all predictions for a completed over exactly once using OverSettlement
 * unique constraint inside a transaction. Safe across restarts and retries.
 */
export async function settleOverPredictions(
  matchId: string,
  inningsId: string,
  inningsNumber: number,
  overNumber: number,
  options: { publish?: boolean } = {},
): Promise<SettledOverResult | null> {
  const settled = await prisma.$transaction(
    async (tx) => {
      const existingSettlement = await tx.overSettlement.findUnique({
        where: {
          matchId_innings_over: {
            matchId,
            innings: inningsNumber,
            over: overNumber,
          },
        },
        select: { id: true },
      });

      if (existingSettlement) {
        return null;
      }

      const overRunsAgg = await tx.ball.aggregate({
        where: {
          inningsId,
          overNumber,
        },
        _sum: {
          totalRuns: true,
        },
      });

      const totalRuns = overRunsAgg._sum.totalRuns ?? 0;
      const actualBucket = classifyOverRuns(totalRuns);

      await tx.overSettlement.create({
        data: {
          matchId,
          innings: inningsNumber,
          over: overNumber,
          totalRuns,
          actualBucket,
        },
      });

      const predictions = await tx.prediction.findMany({
        where: {
          matchId,
          innings: inningsNumber,
          over: overNumber,
        },
      });

      const scoredAt = new Date();
      const scoredPredictions: Array<{
        userId: string;
        bucket: PredictionBucket;
        points: number;
      }> = [];

      for (const pred of predictions) {
        const predictedBucket = pred.bucket as PredictionBucket;
        const points = calculatePredictionPoints(predictedBucket, actualBucket);

        await tx.prediction.update({
          where: { id: pred.id },
          data: {
            points,
            scoredAt,
          },
        });

        scoredPredictions.push({
          userId: pred.userId,
          bucket: predictedBucket,
          points,
        });
      }

      return {
        matchId,
        innings: inningsNumber,
        over: overNumber,
        totalRuns,
        actualBucket,
        scoredPredictions,
      };
    },
    {
      maxWait: 15000,
      timeout: 15000,
    },
  );

  if (!settled) {
    return null;
  }

  if (options.publish !== false) {
    await publishMatchEvent(matchId, {
      type: 'over_completed',
      matchId,
      innings: inningsNumber,
      over: overNumber,
      totalRuns: settled.totalRuns,
      actualBucket: settled.actualBucket,
    });

    await publishMatchEvent(matchId, {
      type: 'prediction_scored',
      matchId,
      innings: inningsNumber,
      over: overNumber,
      totalRuns: settled.totalRuns,
      actualBucket: settled.actualBucket,
      results: settled.scoredPredictions,
    });

    const leaderboard = await getMatchLeaderboard(matchId, { limit: 50, offset: 0 });
    await publishMatchEvent(matchId, {
      type: 'leaderboard_updated',
      matchId,
      leaderboard,
    });
  }

  return settled;
}

/**
 * Computes the match leaderboard by aggregating persisted prediction points
 * joined with valid users, handling ties consistently.
 */
export async function getMatchLeaderboard(
  matchId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<LeaderboardEntry[]> {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const rows = await prisma.$queryRaw<
    Array<{
      user_id: string;
      name: string;
      total_points: number;
      correct_predictions: number;
    }>
  >`
    SELECT
      u.id AS user_id,
      u.name AS name,
      COALESCE(SUM(p.points), 0)::int AS total_points,
      COALESCE(SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END), 0)::int AS correct_predictions
    FROM predictions p
    INNER JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ${matchId}
    GROUP BY u.id, u.name
    ORDER BY total_points DESC, correct_predictions DESC, u.name ASC, u.id ASC
    LIMIT ${limit}
    OFFSET ${offset}
  `;

  let lastPoints: number | null = null;
  let lastCorrect: number | null = null;
  let currentRank = offset;

  return rows.map((row, index) => {
    const pts = Number(row.total_points);
    const correct = Number(row.correct_predictions);
    if (lastPoints !== pts || lastCorrect !== correct) {
      currentRank = offset + index + 1;
      lastPoints = pts;
      lastCorrect = correct;
    }

    return {
      rank: currentRank,
      userId: row.user_id,
      name: row.name,
      points: pts,
      correctPredictions: correct,
    };
  });
}

export async function getUserMatchPredictions(
  matchId: string,
  userId: string,
): Promise<PredictionDTO[]> {
  const rows = await prisma.prediction.findMany({
    where: { matchId, userId },
    orderBy: [{ innings: 'asc' }, { over: 'asc' }],
  });

  return rows.map((r) => ({
    id: r.id,
    innings: r.innings,
    over: r.over,
    bucket: r.bucket as PredictionBucket,
    points: r.points,
    scoredAt: r.scoredAt ? r.scoredAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}
