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
