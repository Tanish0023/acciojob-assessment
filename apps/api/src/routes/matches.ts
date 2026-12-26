import { Router } from 'express';
import { BallsQuerySchema, type BallsResponse, type MatchesResponse } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { NotFoundError } from '../lib/errors';
import { validate } from '../middleware/validate';

export const matchesRouter = Router();

matchesRouter.get('/', async (_req, res, next) => {
  try {
    const matches = await prisma.match.findMany({
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const response: MatchesResponse = {
      matches: matches.map((m) => ({
        id: m.id,
        name: m.name,
        status: m.status,
        currentInnings: m.currentInnings,
        innings: m.innings.map((inn) => ({
          id: inn.id,
          matchId: inn.matchId,
          inningsNumber: inn.inningsNumber,
          battingTeam: inn.battingTeam,
          bowlingTeam: inn.bowlingTeam,
          createdAt: inn.createdAt.toISOString(),
        })),
        createdAt: m.createdAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
      })),
    };

    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.get('/:id/balls', validate({ query: BallsQuerySchema }), async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const since = Number(req.query.since ?? 0);

    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });

    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const balls = await prisma.ball.findMany({
      where: {
        matchId,
        seq: { gt: since },
      },
      orderBy: { seq: 'asc' },
    });

    const response: BallsResponse = {
      balls: balls.map((ball) => ({
        id: ball.id,
        matchId: ball.matchId,
        inningsId: ball.inningsId,
        seq: ball.seq,
        overNumber: ball.overNumber,
        ballNumber: ball.ballNumber,
        batsman: ball.batsman,
        bowler: ball.bowler,
        runs: ball.runs,
        extras: ball.extras,
        extrasType: ball.extrasType,
        totalRuns: ball.totalRuns,
        isLegal: ball.isLegal,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType,
        dismissedPlayer: ball.dismissedPlayer,
        createdAt: ball.createdAt.toISOString(),
      })),
    };

    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});
