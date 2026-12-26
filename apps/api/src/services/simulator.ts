import crypto from 'crypto';
import type { RecordBallInput, WicketType } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import {
  acquireDistributedLock,
  releaseDistributedLock,
  renewDistributedLock,
} from '../lib/redis';
import { recordBall } from './scoring';

const DEMO_MATCH_ID = 'demo';
const LOCK_KEY = 'krikbuzz:simulator:lock:demo';
const LOCK_TTL_MS = 10_000;
const TICK_INTERVAL_MS = 2_500; // At least one delivery every 3 seconds
const MAX_OVERS_PER_INNINGS = 20;
const MAX_WICKETS_PER_INNINGS = 10;

const TEAM_INDIA_BATTERS = [
  'Rohit Sharma',
  'Yashasvi Jaiswal',
  'Virat Kohli',
  'Suryakumar Yadav',
  'Rishabh Pant',
  'Hardik Pandya',
  'Ravindra Jadeja',
  'Axar Patel',
  'Kuldeep Yadav',
  'Jasprit Bumrah',
  'Arshdeep Singh',
];

const TEAM_AUS_BATTERS = [
  'Travis Head',
  'Mitchell Marsh',
  'Steve Smith',
  'Glenn Maxwell',
  'Marcus Stoinis',
  'Tim David',
  'Matthew Wade',
  'Pat Cummins',
  'Mitchell Starc',
  'Adam Zampa',
  'Josh Hazlewood',
];

const TEAM_INDIA_BOWLERS = [
  'Jasprit Bumrah',
  'Arshdeep Singh',
  'Hardik Pandya',
  'Kuldeep Yadav',
  'Axar Patel',
  'Ravindra Jadeja',
];

const TEAM_AUS_BOWLERS = [
  'Mitchell Starc',
  'Josh Hazlewood',
  'Pat Cummins',
  'Adam Zampa',
  'Marcus Stoinis',
  'Glenn Maxwell',
];

const WICKET_TYPES: WicketType[] = ['CAUGHT', 'BOWLED', 'LBW', 'RUN_OUT', 'STUMPED'];

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

function generateRealisticDelivery(
  battingTeam: string,
  wickets: number,
  legalBalls: number,
): RecordBallInput {
  const batters = battingTeam === 'India' ? TEAM_INDIA_BATTERS : TEAM_AUS_BATTERS;
  const bowlers = battingTeam === 'India' ? TEAM_AUS_BOWLERS : TEAM_INDIA_BOWLERS;

  const strikerIndex = Math.min(wickets, batters.length - 1);
  const nonStrikerIndex = Math.min(wickets + 1, batters.length - 1);
  const batsman = Math.random() < 0.65 ? batters[strikerIndex]! : batters[nonStrikerIndex]!;
  const bowler = bowlers[Math.floor(legalBalls / 6) % bowlers.length]!;

  const roll = Math.random();

  if (roll < 0.30) {
    return { batsman, bowler, runs: 0, extras: 0, extrasType: 'NONE', isWicket: false };
  }
  if (roll < 0.62) {
    return { batsman, bowler, runs: 1, extras: 0, extrasType: 'NONE', isWicket: false };
  }
  if (roll < 0.74) {
    return { batsman, bowler, runs: 2, extras: 0, extrasType: 'NONE', isWicket: false };
  }
  if (roll < 0.77) {
    return { batsman, bowler, runs: 3, extras: 0, extrasType: 'NONE', isWicket: false };
  }
  if (roll < 0.87) {
    return { batsman, bowler, runs: 4, extras: 0, extrasType: 'NONE', isWicket: false };
  }
  if (roll < 0.92) {
    return { batsman, bowler, runs: 6, extras: 0, extrasType: 'NONE', isWicket: false };
  }
  if (roll < 0.945) {
    return { batsman, bowler, runs: 0, extras: 1, extrasType: 'WIDE', isWicket: false };
  }
  if (roll < 0.96) {
    return {
      batsman,
      bowler,
      runs: Math.random() < 0.4 ? 1 : 0,
      extras: 1,
      extrasType: 'NO_BALL',
      isWicket: false,
    };
  }
  if (roll < 0.97) {
    return { batsman, bowler, runs: 0, extras: 1, extrasType: 'BYE', isWicket: false };
  }
  if (roll < 0.98) {
    return { batsman, bowler, runs: 0, extras: 1, extrasType: 'LEG_BYE', isWicket: false };
  }

  const wicketType = pickRandom(WICKET_TYPES);
  return {
    batsman,
    bowler,
    runs: 0,
    extras: 0,
    extrasType: 'NONE',
    isWicket: true,
    wicketType,
    dismissedPlayer: batsman,
  };
}

export class BallSimulator {
  private readonly ownerId = crypto.randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private isTickRunning = false;
  private isLeader = false;

  public start(): void {
    if (this.timer) {
      return;
    }

    logger.info({ ownerId: this.ownerId, intervalMs: TICK_INTERVAL_MS }, 'Starting ball simulator');
    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_INTERVAL_MS);
  }

  public async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.isLeader) {
      await releaseDistributedLock(LOCK_KEY, this.ownerId);
      this.isLeader = false;
    }
    logger.info({ ownerId: this.ownerId }, 'Stopped ball simulator');
  }

  private async ensureLeadership(): Promise<boolean> {
    if (this.isLeader) {
      const renewed = await renewDistributedLock(LOCK_KEY, this.ownerId, LOCK_TTL_MS);
      if (renewed) {
        return true;
      }
      this.isLeader = false;
    }

    const acquired = await acquireDistributedLock(LOCK_KEY, this.ownerId, LOCK_TTL_MS);
    if (acquired) {
      this.isLeader = true;
      logger.info({ ownerId: this.ownerId }, 'Acquired simulator leader lock');
    }
    return acquired;
  }

  private async advanceInningsIfComplete(
    currentInnings: number,
    legalBalls: number,
    wickets: number,
  ): Promise<void> {
    const maxLegalBalls = MAX_OVERS_PER_INNINGS * 6;
    if (legalBalls < maxLegalBalls && wickets < MAX_WICKETS_PER_INNINGS) {
      return;
    }

    const nextInningsNumber = currentInnings + 1;
    const isIndiaBatting = nextInningsNumber % 2 === 1;
    const battingTeam = isIndiaBatting ? 'India' : 'Australia';
    const bowlingTeam = isIndiaBatting ? 'Australia' : 'India';

    await prisma.$transaction(async (tx) => {
      await tx.innings.upsert({
        where: {
          matchId_inningsNumber: {
            matchId: DEMO_MATCH_ID,
            inningsNumber: nextInningsNumber,
          },
        },
        update: {},
        create: {
          matchId: DEMO_MATCH_ID,
          inningsNumber: nextInningsNumber,
          battingTeam,
          bowlingTeam,
        },
      });

      await tx.match.update({
        where: { id: DEMO_MATCH_ID },
        data: { currentInnings: nextInningsNumber },
      });
    });

    logger.info(
      { matchId: DEMO_MATCH_ID, previousInnings: currentInnings, nextInnings: nextInningsNumber },
      'Simulator transitioned to next innings',
    );
  }

  public async tick(): Promise<void> {
    if (this.isTickRunning) {
      return;
    }

    this.isTickRunning = true;
    try {
      const leader = await this.ensureLeadership();
      if (!leader) {
        return;
      }

      const match = await prisma.match.findUnique({
        where: { id: DEMO_MATCH_ID },
        include: { innings: true },
      });

      if (!match) {
        logger.warn({ matchId: DEMO_MATCH_ID }, 'Demo match not found; skipping simulator tick');
        return;
      }

      const activeInnings = match.innings.find((inn) => inn.inningsNumber === match.currentInnings);
      if (!activeInnings) {
        logger.warn(
          { matchId: DEMO_MATCH_ID, currentInnings: match.currentInnings },
          'Active innings not found; skipping simulator tick',
        );
        return;
      }

      const priorBalls = await prisma.ball.findMany({
        where: { inningsId: activeInnings.id },
        select: { isLegal: true, isWicket: true },
      });

      let legalBalls = 0;
      let wickets = 0;
      for (const b of priorBalls) {
        if (b.isLegal) legalBalls += 1;
        if (b.isWicket) wickets += 1;
      }

      if (legalBalls >= MAX_OVERS_PER_INNINGS * 6 || wickets >= MAX_WICKETS_PER_INNINGS) {
        await this.advanceInningsIfComplete(match.currentInnings, legalBalls, wickets);
        return;
      }

      const delivery = generateRealisticDelivery(activeInnings.battingTeam, wickets, legalBalls);
      const { event, scorecard } = await recordBall(DEMO_MATCH_ID, delivery);

      logger.debug(
        {
          matchId: DEMO_MATCH_ID,
          seq: event.seq,
          overs: scorecard.overs,
          score: `${scorecard.totalRuns}/${scorecard.wickets}`,
        },
        'Simulator generated delivery',
      );

      await this.advanceInningsIfComplete(
        scorecard.innings,
        scorecard.legalBalls,
        scorecard.wickets,
      );
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Simulator tick error',
      );
    } finally {
      this.isTickRunning = false;
    }
  }
}

export const demoSimulator = new BallSimulator();
