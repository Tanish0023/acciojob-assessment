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

export const CommentaryStatusSchema = z.enum(['PENDING', 'COMPLETED', 'FAILED']);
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
  scorecard?: ScorecardSummary | null;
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

export interface BattingScorecardEntry {
  batsman: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
}

export interface BowlingScorecardEntry {
  bowler: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
}

export interface MatchScorecardResponse {
  scorecard: ScorecardSummary;
  batting: BattingScorecardEntry[];
  bowling: BowlingScorecardEntry[];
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

export const PredictionBucketSchema = z.enum(['0-5', '6-10', '11+']);
export type PredictionBucket = z.infer<typeof PredictionBucketSchema>;

export const CreatePredictionSchema = z
  .object({
    innings: z.number().int().min(1, 'innings must be at least 1'),
    over: z.number().int().min(0, 'over must be 0 or greater'),
    bucket: PredictionBucketSchema,
  })
  .strict();

export type CreatePredictionInput = z.infer<typeof CreatePredictionSchema>;

export interface PredictionDTO {
  id: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points?: number;
  scoredAt?: string | null;
  createdAt?: string;
}

export interface CreatePredictionResponse {
  success: true;
  prediction: PredictionDTO;
}

export interface MyPredictionsResponse {
  predictions: PredictionDTO[];
}

export const LeaderboardQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type LeaderboardQuery = z.infer<typeof LeaderboardQuerySchema>;

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correctPredictions: number;
}

export interface LeaderboardResponse {
  leaderboard: LeaderboardEntry[];
}

export interface WsPredictionLockedEvent {
  type: 'prediction_locked';
  matchId: string;
  innings: number;
  over: number;
}

export interface WsOverCompletedEvent {
  type: 'over_completed';
  matchId: string;
  innings: number;
  over: number;
  totalRuns: number;
  actualBucket: PredictionBucket;
}

export interface WsPredictionScoredEvent {
  type: 'prediction_scored';
  matchId: string;
  innings: number;
  over: number;
  totalRuns: number;
  actualBucket: PredictionBucket;
  results: Array<{
    userId: string;
    bucket: PredictionBucket;
    points: number;
  }>;
}

export interface WsLeaderboardUpdatedEvent {
  type: 'leaderboard_updated';
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface CommentaryDTO {
  id: string;
  ballId: string;
  seq: number;
  text: string;
  status: CommentaryStatus;
  createdAt: string;
}

export interface CommentaryListResponse {
  commentaries: CommentaryDTO[];
}

export interface WsCommentaryUpdatedEvent {
  type: 'commentary_updated';
  matchId: string;
  commentary: CommentaryDTO;
}

export const AskMatchSchema = z
  .object({
    question: z
      .string()
      .trim()
      .min(2, 'Question must be at least 2 characters')
      .max(300, 'Question must be at most 300 characters'),
  })
  .strict();

export type AskMatchInput = z.infer<typeof AskMatchSchema>;

export interface AskMatchResponse {
  answer: string;
}

export const ChatMessageSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, 'Message cannot be empty')
      .max(500, 'Message must be at most 500 characters'),
  })
  .strict();

export type ChatMessageInput = z.infer<typeof ChatMessageSchema>;

export interface ChatMessageDTO {
  id: string;
  user: {
    id?: string;
    name: string;
  };
  text: string;
  createdAt: string;
}

export interface ChatHistoryResponse {
  messages: ChatMessageDTO[];
}

export interface PostChatResponse {
  success: true;
  message: ChatMessageDTO;
}

export interface WsChatMessageEvent {
  type: 'chat_message';
  matchId: string;
  message: ChatMessageDTO;
}

export type WsServerMessage =
  | WsBallEvent
  | WsErrorEvent
  | WsPredictionLockedEvent
  | WsOverCompletedEvent
  | WsPredictionScoredEvent
  | WsLeaderboardUpdatedEvent
  | WsCommentaryUpdatedEvent
  | WsChatMessageEvent;
