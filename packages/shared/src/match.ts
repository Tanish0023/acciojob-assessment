import { z } from 'zod';

export const MatchStatusSchema = z.enum(['LIVE', 'COMPLETED', 'UPCOMING']);
export type MatchStatus = z.infer<typeof MatchStatusSchema>;

export const ExtrasTypeSchema = z.enum(['NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE', 'PENALTY']);
export type ExtrasType = z.infer<typeof ExtrasTypeSchema>;

export const WicketTypeSchema = z.enum([
  'NONE',
  'BOWLED',
  'CAUGHT',
  'LBW',
  'RUN_OUT',
  'STUMPED',
  'HIT_WICKET',
  'RETIRED_OUT',
]);
export type WicketType = z.infer<typeof WicketTypeSchema>;

export const ModerationStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);
export type ModerationStatus = z.infer<typeof ModerationStatusSchema>;

export const CommentaryStatusSchema = z.enum(['PENDING', 'PUBLISHED', 'FAILED']);
export type CommentaryStatus = z.infer<typeof CommentaryStatusSchema>;

export interface InningsDTO {
  id: string;
  matchId: string;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  createdAt: string;
}

export interface MatchDTO {
  id: string;
  name: string;
  status: MatchStatus;
  currentInnings: number;
  innings?: InningsDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface BallDTO {
  id: string;
  matchId: string;
  inningsId: string;
  seq: number;
  overNumber: number;
  ballNumber: number;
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
  createdAt: string;
}

export const BallsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

export type BallsQuery = z.infer<typeof BallsQuerySchema>;

export const RecordBallSchema = z.object({
  batsman: z.string().trim().min(1),
  bowler: z.string().trim().min(1),
  runs: z.number().int().min(0).max(6).default(0),
  extras: z.number().int().min(0).max(10).default(0),
  extrasType: ExtrasTypeSchema.default('NONE'),
  isWicket: z.boolean().default(false),
  wicketType: WicketTypeSchema.default('NONE'),
  dismissedPlayer: z.string().trim().min(1).nullable().optional(),
});

export type RecordBallInput = z.input<typeof RecordBallSchema>;

export interface ScorecardSummary {
  matchId: string;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
}

export const WsQuerySchema = z.object({
  matchId: z.string().trim().min(1, 'matchId is required'),
  since: z.coerce.number().int().min(0).default(0),
});

export type WsQuery = z.infer<typeof WsQuerySchema>;

export interface WsBallPayload {
  id: string;
  innings: number;
  over: number;
  ball: number;
  runs: number;
  extras: number;
  extrasType: string | null;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  batsman: string;
  bowler: string;
  createdAt: string;
}

export interface WsBallEvent {
  type: 'ball';
  seq: number;
  ball: WsBallPayload;
  scorecard: ScorecardSummary;
}

export interface WsErrorEvent {
  type: 'error';
  code: string;
  message: string;
}

export type WsServerMessage = WsBallEvent | WsErrorEvent;
