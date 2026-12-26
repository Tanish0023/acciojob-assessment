export interface BallCommentaryInput {
  over: number;
  ball: number;
  batsman: string;
  bowler: string;
  runs: number;
  extras: number;
  extrasType: string | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
}

export const COMMENTARY_SYSTEM_PROMPT = `You are a professional cricket commentator.

Generate exactly one short, engaging commentary sentence based ONLY on the provided delivery data.

Do not invent:
- Player actions
- Player emotions
- Match context
- Statistics
- Historical records
- Events that are not present in the supplied data.

If the delivery data does not support an interesting observation, provide a simple factual description.

Return only one sentence.`;

export function buildCommentaryPrompt(delivery: BallCommentaryInput): string {
  return `${COMMENTARY_SYSTEM_PROMPT}

Delivery Data (JSON):
${JSON.stringify({
  over: delivery.over,
  ball: delivery.ball,
  batsman: delivery.batsman,
  bowler: delivery.bowler,
  batsmanRuns: delivery.runs,
  extras: delivery.extras,
  extrasType: delivery.extrasType,
  totalRuns: delivery.totalRuns,
  isLegal: delivery.isLegal,
  isWicket: delivery.isWicket,
  wicketType: delivery.wicketType,
  dismissedPlayer: delivery.dismissedPlayer,
})}`;
}

export function buildFallbackCommentary(delivery: BallCommentaryInput): string {
  const overBall = `${delivery.over}.${delivery.ball}`;
  if (delivery.isWicket) {
    const outType = delivery.wicketType ? delivery.wicketType.toLowerCase().replace('_', ' ') : 'out';
    return `${overBall}: ${delivery.bowler} dismisses ${delivery.dismissedPlayer ?? delivery.batsman} (${outType}).`;
  }
  if (delivery.extrasType === 'WIDE') {
    return `${overBall}: ${delivery.bowler} bowls a wide delivery for ${delivery.totalRuns} extra run${delivery.totalRuns === 1 ? '' : 's'}.`;
  }
  if (delivery.extrasType === 'NO_BALL') {
    return `${overBall}: No ball from ${delivery.bowler}, ${delivery.totalRuns} total run${delivery.totalRuns === 1 ? '' : 's'} added.`;
  }
  if (delivery.extrasType === 'BYE' || delivery.extrasType === 'LEG_BYE') {
    const label = delivery.extrasType === 'BYE' ? 'bye' : 'leg bye';
    return `${overBall}: ${delivery.totalRuns} ${label}${delivery.totalRuns === 1 ? '' : 's'} taken off ${delivery.bowler}.`;
  }
  if (delivery.runs === 6) {
    return `${overBall}: ${delivery.batsman} strikes a six off ${delivery.bowler}.`;
  }
  if (delivery.runs === 4) {
    return `${overBall}: ${delivery.batsman} hits a four off ${delivery.bowler}.`;
  }
  if (delivery.runs === 0) {
    return `${overBall}: Dot ball from ${delivery.bowler} to ${delivery.batsman}.`;
  }
  return `${overBall}: ${delivery.batsman} scores ${delivery.runs} run${delivery.runs === 1 ? '' : 's'} off ${delivery.bowler}.`;
}
