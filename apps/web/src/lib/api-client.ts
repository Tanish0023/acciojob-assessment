import type {
  ApiErrorResponse,
  AuthResponse,
  BallsResponse,
  HealthResponse,
  LoginInput,
  MatchesResponse,
  SignupInput,
  UserPublic,
} from '@krikbuzz/shared';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';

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

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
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

  me: (token: string) =>
    request<{ user: UserPublic }>('/auth/me', {
      method: 'GET',
      token,
    }),

  getMatches: () => request<MatchesResponse>('/matches'),

  getMatchBalls: (matchId: string, since = 0) =>
    request<BallsResponse>(`/matches/${encodeURIComponent(matchId)}/balls?since=${since}`),
};
