import { logger } from './logger';

interface MetricsState {
  apiErrors: number;
  wsConnections: number;
  ballsGenerated: number;
  lastBallAt: string | null;
  aiGenerations: number;
  aiFailures: number;
  moderationFailures: number;
  dbErrors: number;
}

const state: MetricsState = {
  apiErrors: 0,
  wsConnections: 0,
  ballsGenerated: 0,
  lastBallAt: null,
  aiGenerations: 0,
  aiFailures: 0,
  moderationFailures: 0,
  dbErrors: 0,
};

export const metrics = {
  incApiError: () => {
    state.apiErrors += 1;
  },
  incWsConnection: () => {
    state.wsConnections += 1;
  },
  decWsConnection: () => {
    state.wsConnections = Math.max(0, state.wsConnections - 1);
  },
  recordBallGenerated: () => {
    state.ballsGenerated += 1;
    state.lastBallAt = new Date().toISOString();
  },
  recordAiSuccess: (operation: string, durationMs: number) => {
    state.aiGenerations += 1;
    logger.debug({ operation, durationMs }, 'metric_ai_success');
  },
  incAiFailure: () => {
    state.aiFailures += 1;
  },
  incModerationFailure: () => {
    state.moderationFailures += 1;
  },
  incDbError: () => {
    state.dbErrors += 1;
  },
  snapshot: (): MetricsState => ({ ...state }),
};
