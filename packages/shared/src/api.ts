import type { BallDTO, MatchDTO } from './match';

export interface HealthResponse {
  status: 'ok';
}

export interface MatchesResponse {
  matches: MatchDTO[];
}

export interface BallsResponse {
  balls: BallDTO[];
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
