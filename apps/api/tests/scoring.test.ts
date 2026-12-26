import { describe, expect, it } from 'vitest';
import {
  calculateRunRate,
  computeDeliveryOutcome,
  computeScorecardFromBalls,
  formatOvers,
} from '../src/services/scoring';

describe('Cricket Scoring Engine', () => {
  it('scores legal deliveries (dot, 1, 2, 3, 4, 6)', () => {
    for (const runs of [0, 1, 2, 3, 4, 6]) {
      const outcome = computeDeliveryOutcome({
        batsman: 'Virat Kohli',
        bowler: 'Mitchell Starc',
        runs,
      });
      expect(outcome.runs).toBe(runs);
      expect(outcome.extras).toBe(0);
      expect(outcome.totalRuns).toBe(runs);
      expect(outcome.isLegal).toBe(true);
      expect(outcome.isWicket).toBe(false);
    }
  });

  it('scores illegal deliveries (wide and no-ball) without counting as legal', () => {
    const wide = computeDeliveryOutcome({
      batsman: 'Rohit Sharma',
      bowler: 'Pat Cummins',
      runs: 2, // should be ignored for batsman on wide
      extras: 1,
      extrasType: 'WIDE',
    });
    expect(wide.isLegal).toBe(false);
    expect(wide.runs).toBe(0);
    expect(wide.extras).toBe(1);
    expect(wide.totalRuns).toBe(1);

    const noBallWithBoundary = computeDeliveryOutcome({
      batsman: 'Suryakumar Yadav',
      bowler: 'Josh Hazlewood',
      runs: 4,
      extras: 1,
      extrasType: 'NO_BALL',
    });
    expect(noBallWithBoundary.isLegal).toBe(false);
    expect(noBallWithBoundary.runs).toBe(4);
    expect(noBallWithBoundary.extras).toBe(1);
    expect(noBallWithBoundary.totalRuns).toBe(5);
  });

  it('scores byes and leg byes as legal deliveries with extras only', () => {
    const bye = computeDeliveryOutcome({
      batsman: 'Rishabh Pant',
      bowler: 'Adam Zampa',
      runs: 2, // batsman runs must be zeroed for BYE
      extras: 2,
      extrasType: 'BYE',
    });
    expect(bye.isLegal).toBe(true);
    expect(bye.runs).toBe(0);
    expect(bye.extras).toBe(2);
    expect(bye.totalRuns).toBe(2);

    const legBye = computeDeliveryOutcome({
      batsman: 'Hardik Pandya',
      bowler: 'Adam Zampa',
      runs: 0,
      extras: 1,
      extrasType: 'LEG_BYE',
    });
    expect(legBye.isLegal).toBe(true);
    expect(legBye.runs).toBe(0);
    expect(legBye.extras).toBe(1);
    expect(legBye.totalRuns).toBe(1);
  });

  it('handles wickets and updates scorecard correctly', () => {
    const wicket = computeDeliveryOutcome({
      batsman: 'Virat Kohli',
      bowler: 'Pat Cummins',
      runs: 0,
      isWicket: true,
      wicketType: 'CAUGHT',
    });
    expect(wicket.isWicket).toBe(true);
    expect(wicket.wicketType).toBe('CAUGHT');
    expect(wicket.dismissedPlayer).toBe('Virat Kohli');

    const scorecard = computeScorecardFromBalls(
      {
        matchId: 'demo',
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
      },
      [
        { totalRuns: 4, isLegal: true, isWicket: false },
        { totalRuns: 1, isLegal: false, isWicket: false }, // wide
        { totalRuns: 6, isLegal: true, isWicket: false },
        { totalRuns: 0, isLegal: true, isWicket: true },
        { totalRuns: 1, isLegal: false, isWicket: false }, // no-ball
        { totalRuns: 2, isLegal: true, isWicket: false },
      ],
    );

    expect(scorecard.totalRuns).toBe(14);
    expect(scorecard.wickets).toBe(1);
    expect(scorecard.legalBalls).toBe(4);
    expect(scorecard.overs).toBe('0.4');
    expect(scorecard.runRate).toBe(21);
  });

  it('calculates overs and run rate strictly from legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(106)).toBe('17.4');

    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(48, 36)).toBe(8);
    expect(calculateRunRate(100, 75)).toBe(8);
  });
});
