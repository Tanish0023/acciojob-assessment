import type {
  ApiErrorResponse,
  AskMatchResponse,
  AuthResponse,
  BallsResponse,
  ChatHistoryResponse,
  CommentaryListResponse,
  CreatePredictionInput,
  CreatePredictionResponse,
  HealthResponse,
  LeaderboardResponse,
  LoginInput,
  MatchScorecardResponse,
  MatchesResponse,
  MyPredictionsResponse,
  PostChatResponse,
  SignupInput,
  UserPublic,
} from '@krikbuzz/shared';

function getApiBaseUrl(): string {
  if (typeof window === 'undefined') {
    if (process.env.API_URL) {
      return new URL('api', process.env.API_URL).toString().replace(/\/$/, '');
    }
    return process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';
  }

  return process.env.NEXT_PUBLIC_API_URL ?? '/api';
}

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions extends RequestInit {
  token?: string | null;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { token, headers, ...rest } = options;

  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has('Content-Type') && rest.body) {
    requestHeaders.set('Content-Type', 'application/json');
  }
  if (token) {
    requestHeaders.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...rest,
    credentials: 'include',
    headers: requestHeaders,
  });

  const isJson = response.headers.get('content-type')?.includes('application/json');
  const payload = isJson ? await response.json() : null;

  if (!response.ok) {
    const errBody = payload as ApiErrorResponse | null;
    throw new ApiClientError(
      response.status,
      errBody?.error?.code ?? 'HTTP_ERROR',
      errBody?.error?.message ?? `Request failed with status ${response.status}`,
      errBody?.error?.details,
    );
  }

  return payload as T;
}

export const apiClient = {
  health: () => request<HealthResponse>('/health'),

  signup: (data: SignupInput) =>
    request<AuthResponse>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  login: (data: LoginInput) =>
    request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  logout: () =>
    request<{ success: boolean }>('/auth/logout', {
      method: 'POST',
    }),

  me: (token?: string | null) =>
    request<{ user: UserPublic }>('/auth/me', {
      method: 'GET',
      token,
    }),

  getMatches: () => request<MatchesResponse>('/matches'),

  getMatchScorecard: (matchId: string) =>
    request<MatchScorecardResponse>(`/matches/${encodeURIComponent(matchId)}/scorecard`),

  getMatchBalls: (matchId: string, since = 0) =>
    request<BallsResponse>(`/matches/${encodeURIComponent(matchId)}/balls?since=${since}`),

  submitPrediction: (matchId: string, token: string | null | undefined, data: CreatePredictionInput) =>
    request<CreatePredictionResponse>(`/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getMyPredictions: (matchId: string, token?: string | null) =>
    request<MyPredictionsResponse>(`/matches/${encodeURIComponent(matchId)}/predictions/me`, {
      method: 'GET',
      token,
    }),

  getLeaderboard: (matchId: string, limit = 50, offset = 0) =>
    request<LeaderboardResponse>(
      `/matches/${encodeURIComponent(matchId)}/leaderboard?limit=${limit}&offset=${offset}`,
    ),

  getCommentaries: (matchId: string) =>
    request<CommentaryListResponse>(`/matches/${encodeURIComponent(matchId)}/commentary`),

  askMatch: (matchId: string, question: string) =>
    request<AskMatchResponse>(`/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  getChatHistory: (matchId: string) =>
    request<ChatHistoryResponse>(`/matches/${encodeURIComponent(matchId)}/chat`),

  postChatMessage: (matchId: string, token: string | null | undefined, text: string) =>
    request<PostChatResponse>(`/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      token,
      body: JSON.stringify({ text }),
    }),
};
