import {
  RecordBallSchema,
  type BattingScorecardEntry,
  type BowlingScorecardEntry,
  type ExtrasType,
  type MatchScorecardResponse,
  type RecordBallInput,
  type ScorecardSummary,
  type WsBallEvent,
} from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { metrics } from '../lib/metrics';
import { NotFoundError } from '../lib/errors';
import { publishMatchEvent } from '../lib/redis';
import { enqueueBallCommentary } from '../queues/commentary.queue';
import { settleOverPredictions } from './predictions';

export interface ComputedDelivery {
  runs: number;
  extras: number;
  extrasType: ExtrasType;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
}

/**
 * Pure cricket scoring rule engine for a single delivery.
 * - Wides & No-balls are illegal deliveries (do not increment legal ball count).
 * - Byes & Leg-byes are legal deliveries; runs go to extras, not batsman runs.
 * - Total runs = batsman runs + applicable extras.
 */
export function computeDeliveryOutcome(rawInput: RecordBallInput): ComputedDelivery {
  const input = RecordBallSchema.parse(rawInput);

  let runs = input.runs;
  let extras = input.extras;
  let isLegal = true;

  switch (input.extrasType) {
    case 'WIDE':
      isLegal = false;
      runs = 0; // Batsman cannot score off a wide
      extras = Math.max(1, extras);
      break;
    case 'NO_BALL':
      isLegal = false;
      // 1 penalty run for no-ball plus any additional runs/byes
      extras = Math.max(1, extras);
      break;
    case 'BYE':
    case 'LEG_BYE':
      isLegal = true;
      runs = 0;
      extras = Math.max(1, extras);
      break;
    case 'PENALTY':
      isLegal = true;
      extras = Math.max(1, extras);
      break;
    case 'NONE':
    default:
      isLegal = true;
      extras = 0;
      break;
  }

  const totalRuns = runs + extras;
  const isWicket = input.isWicket;
  const wicketType = isWicket && input.wicketType !== 'NONE' ? input.wicketType : null;
  const dismissedPlayer = isWicket ? (input.dismissedPlayer ?? input.batsman) : null;

  return {
    runs,
    extras,
    extrasType: input.extrasType,
    totalRuns,
    isLegal,
    isWicket,
    wicketType,
    dismissedPlayer,
  };
}

/**
 * Formats legal ball count into standard cricket overs notation (e.g. 106 -> "17.4").
 */
export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Calculates current run rate using legal balls only: (totalRuns / legalBalls) * 6.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((totalRuns / legalBalls) * 6).toFixed(2));
}

export interface ScorecardBallInput {
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
}

export function computeScorecardFromBalls(
  params: {
    matchId: string;
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
  },
  balls: ScorecardBallInput[],
): ScorecardSummary {
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    totalRuns += ball.totalRuns;
    if (ball.isWicket) {
      wickets += 1;
    }
    if (ball.isLegal) {
      legalBalls += 1;
    }
  }

  return {
    matchId: params.matchId,
    innings: params.inningsNumber,
    battingTeam: params.battingTeam,
    bowlingTeam: params.bowlingTeam,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
  };
}

export interface RecordedBallResult {
  event: WsBallEvent;
  scorecard: ScorecardSummary;
}

/**
 * Persists an immutable Ball record inside a PostgreSQL transaction using row-level
 * locking on the Match row to guarantee monotonic, duplicate-free `seq` numbers
 * under concurrent writes and across server restarts.
 *
 * Publishes the WebSocket event only after the transaction commits.
 */
export async function recordBall(
  matchId: string,
  rawInput: RecordBallInput,
  options: { publish?: boolean } = {},
): Promise<RecordedBallResult> {
  const computed = computeDeliveryOutcome(rawInput);

  const result = await prisma.$transaction(
    async (tx) => {
      // Acquire row-level exclusive lock on the match to serialize seq allocation per match
      const lockedMatches = await tx.$queryRaw<Array<{ id: string; current_innings: number }>>`
      SELECT id, current_innings
      FROM matches
      WHERE id = ${matchId}
      FOR UPDATE
    `;

      const lockedMatch = lockedMatches[0];
      if (!lockedMatch) {
        throw new NotFoundError(`Match '${matchId}' not found`);
      }

      const inningsAggs = await tx.$queryRaw<
        Array<{
          innings_id: string;
          innings_number: number;
          batting_team: string;
          bowling_team: string;
          max_seq: number;
          max_over_number: number;
          total_runs: number;
          wickets: number;
          legal_balls: number;
        }>
      >`
        SELECT
          i.id AS innings_id,
          i.innings_number,
          i.batting_team,
          i.bowling_team,
          COALESCE((SELECT MAX(seq) FROM balls WHERE match_id = ${matchId}), 0)::int AS max_seq,
          COALESCE(MAX(b.over_number), -1)::int AS max_over_number,
          COALESCE(SUM(b.total_runs), 0)::int AS total_runs,
          COALESCE(SUM(CASE WHEN b.is_wicket THEN 1 ELSE 0 END), 0)::int AS wickets,
          COALESCE(SUM(CASE WHEN b.is_legal THEN 1 ELSE 0 END), 0)::int AS legal_balls
        FROM innings i
        LEFT JOIN balls b ON b.innings_id = i.id
        WHERE i.match_id = ${matchId} AND i.innings_number = ${lockedMatch.current_innings}
        GROUP BY i.id
      `;

      const inningsAgg = inningsAggs[0];
      if (!inningsAgg) {
        throw new NotFoundError(
          `Innings ${lockedMatch.current_innings} not found for match '${matchId}'`,
        );
      }

      const nextSeq = Number(inningsAgg.max_seq) + 1;
      const priorLegalBalls = Number(inningsAgg.legal_balls);
      const overNumber = Math.floor(priorLegalBalls / 6);
      const ballNumber = (priorLegalBalls % 6) + 1;
      const isFirstBallOfOver = overNumber > Number(inningsAgg.max_over_number);

      const createdBall = await tx.ball.create({
        data: {
          matchId,
          inningsId: inningsAgg.innings_id,
          seq: nextSeq,
          overNumber,
          ballNumber,
          batsman: rawInput.batsman,
          bowler: rawInput.bowler,
          runs: computed.runs,
          extras: computed.extras,
          extrasType: computed.extrasType === 'NONE' ? null : computed.extrasType,
          totalRuns: computed.totalRuns,
          isLegal: computed.isLegal,
          isWicket: computed.isWicket,
          wicketType: computed.wicketType,
          dismissedPlayer: computed.dismissedPlayer,
        },
      });

      const newTotalRuns = Number(inningsAgg.total_runs) + createdBall.totalRuns;
      const newWickets = Number(inningsAgg.wickets) + (createdBall.isWicket ? 1 : 0);
      const newLegalBalls = priorLegalBalls + (createdBall.isLegal ? 1 : 0);

      const scorecard: ScorecardSummary = {
        matchId,
        innings: inningsAgg.innings_number,
        battingTeam: inningsAgg.batting_team,
        bowlingTeam: inningsAgg.bowling_team,
        totalRuns: newTotalRuns,
        wickets: newWickets,
        legalBalls: newLegalBalls,
        overs: formatOvers(newLegalBalls),
        runRate: calculateRunRate(newTotalRuns, newLegalBalls),
      };

      const event: WsBallEvent = {
        type: 'ball',
        seq: createdBall.seq,
        ball: {
          id: createdBall.id,
          innings: inningsAgg.innings_number,
          over: createdBall.overNumber,
          ball: createdBall.ballNumber,
          runs: createdBall.runs,
          extras: createdBall.extras,
          extrasType: createdBall.extrasType,
          totalRuns: createdBall.totalRuns,
          isLegal: createdBall.isLegal,
          isWicket: createdBall.isWicket,
          wicketType: createdBall.wicketType,
          dismissedPlayer: createdBall.dismissedPlayer,
          batsman: createdBall.batsman,
          bowler: createdBall.bowler,
          createdAt: createdBall.createdAt.toISOString(),
        },
        scorecard,
      };

      const isOverCompleted = createdBall.isLegal && newLegalBalls % 6 === 0;

      return {
        event,
        scorecard,
        inningsId: inningsAgg.innings_id,
        inningsNumber: inningsAgg.innings_number,
        overNumber,
        isFirstBallOfOver,
        isOverCompleted,
      };
    },
    {
      maxWait: 30000,
      timeout: 30000,
    },
  );

  const shouldPublish = options.publish !== false;

  metrics.recordBallGenerated();

  if (shouldPublish) {
    await publishMatchEvent(matchId, result.event);
    if (result.isFirstBallOfOver) {
      await publishMatchEvent(matchId, {
        type: 'prediction_locked',
        matchId,
        innings: result.inningsNumber,
        over: result.overNumber,
      });
    }

    // Non-blocking background commentary enqueue
    void enqueueBallCommentary({
      matchId,
      ballId: result.event.ball.id,
      seq: result.event.seq,
      delivery: {
        over: result.event.ball.over,
        ball: result.event.ball.ball,
        batsman: result.event.ball.batsman,
        bowler: result.event.ball.bowler,
        runs: result.event.ball.runs,
        extras: result.event.ball.extras,
        extrasType: result.event.ball.extrasType,
        totalRuns: result.event.ball.totalRuns,
        isLegal: result.event.ball.isLegal,
        isWicket: result.event.ball.isWicket,
        wicketType: result.event.ball.wicketType,
        dismissedPlayer: result.event.ball.dismissedPlayer,
      },
    }).catch((err) => {
      logger.warn(
        { ballId: result.event.ball.id, err: err instanceof Error ? err.message : String(err) },
        'Failed to enqueue ball commentary job',
      );
    });
  }

  if (result.isOverCompleted) {
    await settleOverPredictions(
      matchId,
      result.inningsId,
      result.inningsNumber,
      result.overNumber,
      { publish: shouldPublish },
    );
  }

  return {
    event: result.event,
    scorecard: result.scorecard,
  };
}

/**
 * Computes full innings, batting, and bowling scorecards from persisted Ball records.
 */
export async function getMatchScorecard(matchId: string): Promise<MatchScorecardResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: { innings: true },
  });

  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ?? match.innings[0];

  if (!activeInnings) {
    return {
      scorecard: {
        matchId,
        innings: match.currentInnings,
        battingTeam: 'TBD',
        bowlingTeam: 'TBD',
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
      },
      batting: [],
      bowling: [],
    };
  }

  const balls = await prisma.ball.findMany({
    where: { matchId, inningsId: activeInnings.id },
    orderBy: { seq: 'asc' },
  });

  const scorecard = computeScorecardFromBalls(
    {
      matchId,
      inningsNumber: activeInnings.inningsNumber,
      battingTeam: activeInnings.battingTeam,
      bowlingTeam: activeInnings.bowlingTeam,
    },
    balls,
  );

  const battingMap = new Map<
    string,
    { runs: number; ballsFaced: number; fours: number; sixes: number; isOut: boolean }
  >();
  const bowlingMap = new Map<
    string,
    { legalBalls: number; runsConceded: number; wickets: number }
  >();

  for (const b of balls) {
    // Batting stats: wides do not count as balls faced
    const bat = battingMap.get(b.batsman) ?? {
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
    };
    bat.runs += b.runs;
    if (b.extrasType !== 'WIDE') {
      bat.ballsFaced += 1;
    }
    if (b.runs === 4) bat.fours += 1;
    if (b.runs === 6) bat.sixes += 1;
    if (b.isWicket && (!b.dismissedPlayer || b.dismissedPlayer === b.batsman)) {
      bat.isOut = true;
    }
    battingMap.set(b.batsman, bat);

    if (b.isWicket && b.dismissedPlayer && b.dismissedPlayer !== b.batsman) {
      const dismissed = battingMap.get(b.dismissedPlayer) ?? {
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        isOut: true,
      };
      dismissed.isOut = true;
      battingMap.set(b.dismissedPlayer, dismissed);
    }

    // Bowling stats: byes and leg-byes are not conceded by the bowler
    const bowl = bowlingMap.get(b.bowler) ?? {
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
    };
    if (b.isLegal) {
      bowl.legalBalls += 1;
    }
    if (b.extrasType !== 'BYE' && b.extrasType !== 'LEG_BYE') {
      bowl.runsConceded += b.totalRuns;
    }
    if (b.isWicket && b.wicketType !== 'RUN_OUT') {
      bowl.wickets += 1;
    }
    bowlingMap.set(b.bowler, bowl);
  }

  const batting: BattingScorecardEntry[] = Array.from(battingMap.entries()).map(
    ([batsman, stats]) => ({
      batsman,
      runs: stats.runs,
      ballsFaced: stats.ballsFaced,
      fours: stats.fours,
      sixes: stats.sixes,
      strikeRate:
        stats.ballsFaced > 0 ? Number(((stats.runs / stats.ballsFaced) * 100).toFixed(2)) : 0,
      isOut: stats.isOut,
    }),
  );

  const bowling: BowlingScorecardEntry[] = Array.from(bowlingMap.entries()).map(
    ([bowler, stats]) => ({
      bowler,
      legalBalls: stats.legalBalls,
      overs: formatOvers(stats.legalBalls),
      runsConceded: stats.runsConceded,
      wickets: stats.wickets,
      economy:
        stats.legalBalls > 0
          ? Number(((stats.runsConceded / stats.legalBalls) * 6).toFixed(2))
          : 0,
    }),
  );

  return { scorecard, batting, bowling };
}
