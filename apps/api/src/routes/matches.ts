import { Router } from 'express';
import {
  AskMatchSchema,
  BallsQuerySchema,
  ChatMessageSchema,
  CreatePredictionSchema,
  LeaderboardQuerySchema,
  RecordBallSchema,
  type AskMatchInput,
  type AskMatchResponse,
  type BallsResponse,
  type ChatHistoryResponse,
  type ChatMessageInput,
  type CommentaryListResponse,
  type CreatePredictionInput,
  type CreatePredictionResponse,
  type LeaderboardResponse,
  type MatchesResponse,
  type MyPredictionsResponse,
  type PostChatResponse,
  type RecordBallInput,
} from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { NotFoundError } from '../lib/errors';
import { validate } from '../middleware/validate';
import { requireAuth, requireRole } from '../middleware/auth';
import {
  getMatchLeaderboard,
  getUserMatchPredictions,
  submitPrediction,
} from '../services/predictions';
import { askMatchService } from '../modules/ai/ask-match.service';
import { getChatHistory, postChatMessage } from '../services/chat.service';
import { getMatchScorecard, recordBall } from '../services/scoring';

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

    const enrichedMatches = await Promise.all(
      matches.map(async (m) => {
        const { scorecard } = await getMatchScorecard(m.id);
        return {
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
          scorecard,
          createdAt: m.createdAt.toISOString(),
          updatedAt: m.updatedAt.toISOString(),
        };
      }),
    );

    const response: MatchesResponse = {
      matches: enrichedMatches,
    };

    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.get('/:id/scorecard', async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const scorecard = await getMatchScorecard(matchId);
    res.status(200).json(scorecard);
  } catch (error) {
    next(error);
  }
});

matchesRouter.post(
  '/:id/predictions',
  requireAuth,
  requireRole('FAN'),
  validate({ body: CreatePredictionSchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const userId = req.user!.sub;
      const body = req.body as CreatePredictionInput;

      const prediction = await submitPrediction(matchId, userId, body);
      const response: CreatePredictionResponse = {
        success: true,
        prediction,
      };

      res.status(201).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const userId = req.user!.sub;
    const predictions = await getUserMatchPredictions(matchId, userId);
    const response: MyPredictionsResponse = { predictions };
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.get(
  '/:id/leaderboard',
  validate({ query: LeaderboardQuerySchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const limit = Number(req.query.limit ?? 50);
      const offset = Number(req.query.offset ?? 0);

      const leaderboard = await getMatchLeaderboard(matchId, { limit, offset });
      const response: LeaderboardResponse = { leaderboard };
      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.get('/:id/commentary', async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });

    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const commentaries = await prisma.commentary.findMany({
      where: {
        ball: { matchId },
      },
      include: {
        ball: {
          select: { seq: true },
        },
      },
      orderBy: {
        ball: { seq: 'desc' },
      },
      take: 30,
    });

    const response: CommentaryListResponse = {
      commentaries: commentaries.reverse().map((c) => ({
        id: c.id,
        ballId: c.ballId,
        seq: c.ball.seq,
        text: c.text,
        status: c.status,
        createdAt: c.createdAt.toISOString(),
      })),
    };

    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.post(
  '/:id/ask',
  validate({ body: AskMatchSchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const { question } = req.body as AskMatchInput;
      const answer = await askMatchService.answerQuestion(matchId, question);
      const response: AskMatchResponse = { answer };
      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.get('/:id/chat', async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const messages = await getChatHistory(matchId, 50);
    const response: ChatHistoryResponse = { messages };
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.post(
  '/:id/chat',
  requireAuth,
  requireRole('FAN'),
  validate({ body: ChatMessageSchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const userId = req.user!.sub;
      const { text } = req.body as ChatMessageInput;
      const message = await postChatMessage(matchId, userId, text);
      const response: PostChatResponse = {
        success: true,
        message,
      };
      res.status(201).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.post(
  '/:id/simulate',
  requireAuth,
  requireRole('ADMIN'),
  validate({ body: RecordBallSchema.partial() }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const body = req.body as Partial<RecordBallInput>;
      const delivery: RecordBallInput = {
        batsman: body.batsman ?? 'Virat Kohli',
        bowler: body.bowler ?? 'Mitchell Starc',
        runs: body.runs ?? 1,
        extras: body.extras ?? 0,
        extrasType: body.extrasType ?? 'NONE',
        isWicket: body.isWicket ?? false,
        wicketType: body.wicketType ?? 'NONE',
        dismissedPlayer: body.dismissedPlayer ?? null,
      };

      const result = await recordBall(matchId, delivery);
      res.status(201).json({
        success: true,
        event: result.event,
        scorecard: result.scorecard,
      });
    } catch (error) {
      next(error);
    }
  },
);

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

matchesRouter.post(
  '/:id/predictions',
  requireAuth,
  requireRole('FAN'),
  validate({ body: CreatePredictionSchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const userId = req.user!.sub;
      const body = req.body as CreatePredictionInput;

      const prediction = await submitPrediction(matchId, userId, body);
      const response: CreatePredictionResponse = {
        success: true,
        prediction,
      };

      res.status(201).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const userId = req.user!.sub;
    const predictions = await getUserMatchPredictions(matchId, userId);
    const response: MyPredictionsResponse = { predictions };
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.get(
  '/:id/leaderboard',
  validate({ query: LeaderboardQuerySchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const limit = Number(req.query.limit ?? 50);
      const offset = Number(req.query.offset ?? 0);

      const leaderboard = await getMatchLeaderboard(matchId, { limit, offset });
      const response: LeaderboardResponse = { leaderboard };
      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.get('/:id/commentary', async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });

    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const commentaries = await prisma.commentary.findMany({
      where: {
        ball: { matchId },
      },
      include: {
        ball: {
          select: { seq: true },
        },
      },
      orderBy: {
        ball: { seq: 'desc' },
      },
      take: 30,
    });

    const response: CommentaryListResponse = {
      commentaries: commentaries.reverse().map((c) => ({
        id: c.id,
        ballId: c.ballId,
        seq: c.ball.seq,
        text: c.text,
        status: c.status,
        createdAt: c.createdAt.toISOString(),
      })),
    };

    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.post(
  '/:id/ask',
  validate({ body: AskMatchSchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const { question } = req.body as AskMatchInput;
      const answer = await askMatchService.answerQuestion(matchId, question);
      const response: AskMatchResponse = { answer };
      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.get('/:id/chat', async (req, res, next) => {
  try {
    const matchId = String(req.params.id);
    const messages = await getChatHistory(matchId, 50);
    const response: ChatHistoryResponse = { messages };
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

matchesRouter.post(
  '/:id/chat',
  requireAuth,
  requireRole('FAN'),
  validate({ body: ChatMessageSchema }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const userId = req.user!.sub;
      const { text } = req.body as ChatMessageInput;
      const message = await postChatMessage(matchId, userId, text);
      const response: PostChatResponse = {
        success: true,
        message,
      };
      res.status(201).json(response);
    } catch (error) {
      next(error);
    }
  },
);

matchesRouter.post(
  '/:id/simulate',
  requireAuth,
  requireRole('ADMIN'),
  validate({ body: RecordBallSchema.partial() }),
  async (req, res, next) => {
    try {
      const matchId = String(req.params.id);
      const body = req.body as Partial<RecordBallInput>;
      const delivery: RecordBallInput = {
        batsman: body.batsman ?? 'Virat Kohli',
        bowler: body.bowler ?? 'Mitchell Starc',
        runs: body.runs ?? 1,
        extras: body.extras ?? 0,
        extrasType: body.extrasType ?? 'NONE',
        isWicket: body.isWicket ?? false,
        wicketType: body.wicketType ?? 'NONE',
        dismissedPlayer: body.dismissedPlayer ?? null,
      };

      const result = await recordBall(matchId, delivery);
      res.status(201).json({
        success: true,
        event: result.event,
        scorecard: result.scorecard,
      });
    } catch (error) {
      next(error);
    }
  },
);
