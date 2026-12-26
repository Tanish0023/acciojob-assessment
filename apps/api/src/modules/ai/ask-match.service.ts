import { prisma } from '../../lib/prisma';
import { NotFoundError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { calculateRunRate, formatOvers } from '../../services/scoring';
import { AiService } from './ai.service';
import { defaultAiService } from './commentary.service';
import { buildAskMatchFormatPrompt } from './prompts/ask-match.prompt';

export type MatchQuestionIntent =
  | 'TOP_SCORER'
  | 'TOTAL_RUNS'
  | 'CURRENT_SCORE'
  | 'CURRENT_RUN_RATE'
  | 'WICKETS'
  | 'BATTING_TEAM'
  | 'BOWLING_TEAM'
  | 'CURRENT_OVER'
  | 'TOTAL_BOUNDARIES'
  | 'SIXES'
  | 'FOURS'
  | 'MOST_WICKETS'
  | 'MATCH_STATUS'
  | 'UNSUPPORTED';

export const UNSUPPORTED_ANSWER = "I don't have enough match data to answer that.";

export function parseQuestionIntent(question: string): MatchQuestionIntent {
  const q = question.toLowerCase().trim();

  if (/\b(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer|who\s*scored\s*(the\s*)?most)\b/.test(q)) {
    return 'TOP_SCORER';
  }
  if (/\b(most\s*wickets|top\s*bowler|highest\s*wicket|leading\s*wicket)\b/.test(q)) {
    return 'MOST_WICKETS';
  }
  if (/\b(run\s*rate|crr|runs\s*per\s*over)\b/.test(q)) {
    return 'CURRENT_RUN_RATE';
  }
  if (/\b(current\s*score|score\s*now|what\s*is\s*the\s*score|match\s*score)\b/.test(q)) {
    return 'CURRENT_SCORE';
  }
  if (/\b(total\s*runs|how\s*many\s*runs|runs\s*scored)\b/.test(q)) {
    return 'TOTAL_RUNS';
  }
  if (/\b(how\s*many\s*wickets|number\s*of\s*wickets|wickets\s*fallen|wickets\s*lost|wickets)\b/.test(q)) {
    return 'WICKETS';
  }
  if (/\b(batting\s*team|who\s*is\s*batting|which\s*team\s*is\s*batting)\b/.test(q)) {
    return 'BATTING_TEAM';
  }
  if (/\b(bowling\s*team|who\s*is\s*bowling|which\s*team\s*is\s*bowling|fielding\s*team)\b/.test(q)) {
    return 'BOWLING_TEAM';
  }
  if (/\b(current\s*over|which\s*over|how\s*many\s*overs|overs\s*bowled|overs)\b/.test(q)) {
    return 'CURRENT_OVER';
  }
  if (/\b(total\s*boundaries|how\s*many\s*boundaries|boundaries)\b/.test(q)) {
    return 'TOTAL_BOUNDARIES';
  }
  if (/\b(how\s*many\s*sixes|number\s*of\s*sixes|sixes)\b/.test(q)) {
    return 'SIXES';
  }
  if (/\b(how\s*many\s*fours|number\s*of\s*fours|fours)\b/.test(q)) {
    return 'FOURS';
  }
  if (/\b(match\s*status|status\s*of\s*the\s*match|is\s*the\s*match\s*live)\b/.test(q)) {
    return 'MATCH_STATUS';
  }

  return 'UNSUPPORTED';
}

/**
 * Prevents AI-generated numeric hallucinations by ensuring every number
 * in the formatted text appears in the authoritative database payload.
 */
export function verifyGroundedNumbers(aiText: string, allowedNumbers: Array<number | string>): boolean {
  const aiNumbers = aiText.match(/\d+(?:\.\d+)?/g) ?? [];
  if (aiNumbers.length === 0) {
    return true;
  }
  const allowedSet = new Set(allowedNumbers.map((n) => String(n)));
  return aiNumbers.every((num) => allowedSet.has(num));
}

export class AskMatchService {
  private readonly aiService: AiService;

  constructor(aiService: AiService) {
    this.aiService = aiService;
  }

  public async answerQuestion(matchId: string, question: string): Promise<string> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const intent = parseQuestionIntent(question);
    if (intent === 'UNSUPPORTED') {
      return UNSUPPORTED_ANSWER;
    }

    const activeInnings = match.innings.find((inn) => inn.inningsNumber === match.currentInnings);

    if (intent === 'MATCH_STATUS') {
      const payload = { match: match.name, status: match.status, currentInnings: match.currentInnings };
      const template = `${match.name} is currently ${match.status} (Innings ${match.currentInnings}).`;
      return this.formatAnswer(question, payload, template, [match.currentInnings]);
    }

    if (!activeInnings) {
      return UNSUPPORTED_ANSWER;
    }

    if (intent === 'BATTING_TEAM') {
      const payload = { battingTeam: activeInnings.battingTeam, innings: activeInnings.inningsNumber };
      const template = `${activeInnings.battingTeam} is currently batting in Innings ${activeInnings.inningsNumber}.`;
      return this.formatAnswer(question, payload, template, [activeInnings.inningsNumber]);
    }

    if (intent === 'BOWLING_TEAM') {
      const payload = { bowlingTeam: activeInnings.bowlingTeam, innings: activeInnings.inningsNumber };
      const template = `${activeInnings.bowlingTeam} is currently bowling in Innings ${activeInnings.inningsNumber}.`;
      return this.formatAnswer(question, payload, template, [activeInnings.inningsNumber]);
    }

    // All remaining intents require stored Ball data
    const ballCount = await prisma.ball.count({
      where: { matchId, inningsId: activeInnings.id },
    });

    if (ballCount === 0) {
      return UNSUPPORTED_ANSWER;
    }

    if (intent === 'TOP_SCORER') {
      const topRows = await prisma.ball.groupBy({
        by: ['batsman'],
        where: { matchId, inningsId: activeInnings.id },
        _sum: { runs: true },
        orderBy: { _sum: { runs: 'desc' } },
        take: 1,
      });

      const top = topRows[0];
      if (!top || top._sum.runs === null) {
        return UNSUPPORTED_ANSWER;
      }

      const runs = top._sum.runs;
      const payload = { player: top.batsman, runs };
      const template = `${top.batsman} is currently the top scorer with ${runs} runs.`;
      return this.formatAnswer(question, payload, template, [runs]);
    }

    if (intent === 'MOST_WICKETS') {
      const wicketRows = await prisma.ball.groupBy({
        by: ['bowler'],
        where: { matchId, inningsId: activeInnings.id, isWicket: true },
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: 1,
      });

      const topBowler = wicketRows[0];
      if (!topBowler || topBowler._count.id === 0) {
        return 'No wickets have fallen in the current innings yet.';
      }

      const wickets = topBowler._count.id;
      const payload = { bowler: topBowler.bowler, wickets };
      const template = `${topBowler.bowler} has taken the most wickets with ${wickets} wicket${wickets === 1 ? '' : 's'}.`;
      return this.formatAnswer(question, payload, template, [wickets]);
    }

    const balls = await prisma.ball.findMany({
      where: { matchId, inningsId: activeInnings.id },
      select: {
        runs: true,
        totalRuns: true,
        isLegal: true,
        isWicket: true,
      },
    });

    let totalRuns = 0;
    let wickets = 0;
    let legalBalls = 0;
    let fours = 0;
    let sixes = 0;

    for (const b of balls) {
      totalRuns += b.totalRuns;
      if (b.isWicket) wickets += 1;
      if (b.isLegal) legalBalls += 1;
      if (b.runs === 4) fours += 1;
      if (b.runs === 6) sixes += 1;
    }

    const overs = formatOvers(legalBalls);
    const runRate = calculateRunRate(totalRuns, legalBalls);

    switch (intent) {
      case 'TOTAL_RUNS': {
        const template = `${activeInnings.battingTeam} has scored ${totalRuns} total runs in Innings ${activeInnings.inningsNumber}.`;
        return this.formatAnswer(question, { battingTeam: activeInnings.battingTeam, totalRuns }, template, [
          totalRuns,
          activeInnings.inningsNumber,
        ]);
      }
      case 'CURRENT_SCORE': {
        const template = `${activeInnings.battingTeam} is ${totalRuns}/${wickets} in ${overs} overs.`;
        return this.formatAnswer(
          question,
          { battingTeam: activeInnings.battingTeam, totalRuns, wickets, overs },
          template,
          [totalRuns, wickets, overs],
        );
      }
      case 'CURRENT_RUN_RATE': {
        const template = `The current run rate for ${activeInnings.battingTeam} is ${runRate.toFixed(2)} runs per over.`;
        return this.formatAnswer(
          question,
          { battingTeam: activeInnings.battingTeam, runRate: runRate.toFixed(2) },
          template,
          [runRate.toFixed(2), runRate],
        );
      }
      case 'WICKETS': {
        const template = `${activeInnings.battingTeam} has lost ${wickets} wicket${wickets === 1 ? '' : 's'}.`;
        return this.formatAnswer(question, { battingTeam: activeInnings.battingTeam, wickets }, template, [
          wickets,
        ]);
      }
      case 'CURRENT_OVER': {
        const template = `The match is currently at ${overs} overs in Innings ${activeInnings.inningsNumber}.`;
        return this.formatAnswer(
          question,
          { overs, innings: activeInnings.inningsNumber },
          template,
          [overs, activeInnings.inningsNumber],
        );
      }
      case 'FOURS': {
        const template = `There have been ${fours} four${fours === 1 ? '' : 's'} hit in Innings ${activeInnings.inningsNumber}.`;
        return this.formatAnswer(question, { fours, innings: activeInnings.inningsNumber }, template, [
          fours,
          activeInnings.inningsNumber,
        ]);
      }
      case 'SIXES': {
        const template = `There have been ${sixes} six${sixes === 1 ? '' : 'es'} hit in Innings ${activeInnings.inningsNumber}.`;
        return this.formatAnswer(question, { sixes, innings: activeInnings.inningsNumber }, template, [
          sixes,
          activeInnings.inningsNumber,
        ]);
      }
      case 'TOTAL_BOUNDARIES': {
        const totalBoundaries = fours + sixes;
        const template = `There have been ${totalBoundaries} total boundaries (${fours} fours and ${sixes} sixes).`;
        return this.formatAnswer(
          question,
          { totalBoundaries, fours, sixes },
          template,
          [totalBoundaries, fours, sixes],
        );
      }
      default:
        return UNSUPPORTED_ANSWER;
    }
  }

  private async formatAnswer(
    question: string,
    factualPayload: unknown,
    templateAnswer: string,
    allowedNumbers: Array<number | string>,
  ): Promise<string> {
    if (!this.aiService.isConfigured()) {
      return templateAnswer;
    }

    try {
      const prompt = buildAskMatchFormatPrompt(question, factualPayload, templateAnswer);
      const { text } = await this.aiService.generateText(prompt, {
        operation: 'ask_match_format',
        maxRetries: 1,
      });

      if (!verifyGroundedNumbers(text, allowedNumbers)) {
        logger.warn(
          { question, aiText: text, allowedNumbers },
          'AI response contained ungrounded numbers; falling back to deterministic template',
        );
        return templateAnswer;
      }

      return text;
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Ask Match AI formatting failed; returning deterministic template',
      );
      return templateAnswer;
    }
  }
}

export const askMatchService = new AskMatchService(defaultAiService);
