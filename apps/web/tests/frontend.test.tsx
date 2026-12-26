import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMatchStore, getPersistedLastSeq } from '@/store/match-store';
import { ScoreboardHeader } from '@/components/match/scoreboard-header';
import { BallFeed } from '@/components/match/ball-feed';
import { PredictionsPanel } from '@/components/match/predictions-panel';
import { ToastProvider } from '@/components/ui/toast';

// Mock next/navigation
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/matches/demo',
  useSearchParams: () => new URLSearchParams(),
}));

// Mock auth context for component tests
const mockSubmitPrediction = vi.fn();
const mockGetMyPredictions = vi.fn();

vi.mock('@/context/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'fan-1', name: 'Test Fan', email: 'fan@example.com', role: 'FAN' },
    token: 'mock-jwt',
    isLoading: false,
    isAuthenticated: true,
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
  }),
}));

vi.mock('@/lib/api-client', () => ({
  ApiClientError: class ApiClientError extends Error {
    statusCode: number;
    code: string;
    constructor(statusCode: number, code: string, message: string) {
      super(message);
      this.statusCode = statusCode;
      this.code = code;
    }
  },
  apiClient: {
    getMyPredictions: (...args: unknown[]) => mockGetMyPredictions(...args),
    submitPrediction: (...args: unknown[]) => mockSubmitPrediction(...args),
  },
}));

function renderWithProviders(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Frontend Store & Component Tests', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockGetMyPredictions.mockReset();
    mockSubmitPrediction.mockReset();
    useMatchStore.setState({
      matchId: null,
      lastSeq: 0,
      balls: [],
      scorecard: null,
      commentaries: {},
      lockedOvers: {},
      completedOvers: {},
      chatMessages: [],
      leaderboard: null,
      lastScoredAt: null,
    });
    useMatchStore.getState().initMatch('demo');
  });

  it('Zustand store processes balls in order, rejects duplicates/older seq, and persists lastSeq', () => {
    const store = useMatchStore.getState();
    store.applyWsMessage({
      type: 'ball',
      seq: 5,
      ball: {
        id: 'b5',
        innings: 1,
        over: 0,
        ball: 5,
        runs: 4,
        extras: 0,
        extrasType: null,
        totalRuns: 4,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        batsman: 'Virat Kohli',
        bowler: 'Mitchell Starc',
        createdAt: new Date().toISOString(),
      },
      scorecard: {
        matchId: 'demo',
        innings: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 10,
        wickets: 0,
        legalBalls: 5,
        overs: '0.5',
        runRate: 12,
      },
    });

    // Older / duplicate seq must be ignored
    store.applyWsMessage({
      type: 'ball',
      seq: 4,
      ball: {
        id: 'b4',
        innings: 1,
        over: 0,
        ball: 4,
        runs: 1,
        extras: 0,
        extrasType: null,
        totalRuns: 1,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        batsman: 'Virat Kohli',
        bowler: 'Mitchell Starc',
        createdAt: new Date().toISOString(),
      },
      scorecard: {
        matchId: 'demo',
        innings: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 6,
        wickets: 0,
        legalBalls: 4,
        overs: '0.4',
        runRate: 9,
      },
    });

    const updated = useMatchStore.getState();
    expect(updated.lastSeq).toBe(5);
    expect(updated.balls).toHaveLength(1);
    expect(updated.scorecard?.totalRuns).toBe(10);
    expect(getPersistedLastSeq('demo')).toBe(5);
  });

  it('ScoreboardHeader and BallFeed render live score and AI commentary', () => {
    const store = useMatchStore.getState();
    store.setConnectionStatus('connected');
    store.applyWsMessage({
      type: 'ball',
      seq: 1,
      ball: {
        id: 'b1',
        innings: 1,
        over: 0,
        ball: 1,
        runs: 6,
        extras: 0,
        extrasType: null,
        totalRuns: 6,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        batsman: 'Rohit Sharma',
        bowler: 'Pat Cummins',
        createdAt: new Date().toISOString(),
      },
      scorecard: {
        matchId: 'demo',
        innings: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 6,
        wickets: 0,
        legalBalls: 1,
        overs: '0.1',
        runRate: 36,
      },
    });
    store.applyWsMessage({
      type: 'commentary_updated',
      matchId: 'demo',
      commentary: {
        id: 'c1',
        ballId: 'b1',
        seq: 1,
        text: 'Rohit Sharma launches Pat Cummins over long-on for six!',
        status: 'COMPLETED',
        createdAt: new Date().toISOString(),
      },
    });

    renderWithProviders(
      <>
        <ScoreboardHeader />
        <BallFeed />
      </>,
    );

    expect(screen.getByText('6/0')).toBeInTheDocument();
    expect(screen.getAllByText('0.1').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('LIVE STREAM')).toBeInTheDocument();
    expect(
      screen.getByText('Rohit Sharma launches Pat Cummins over long-on for six!'),
    ).toBeInTheDocument();
  });

  it('PredictionsPanel submits prediction and disables buttons when locked or submitted', async () => {
    mockGetMyPredictions.mockResolvedValue({ predictions: [] });
    mockSubmitPrediction.mockResolvedValue({
      success: true,
      prediction: { id: 'p1', innings: 1, over: 1, bucket: '6-10' },
    });

    renderWithProviders(<PredictionsPanel matchId="demo" fallbackInnings={1} />);

    const btn = await screen.findByRole('button', { name: /6 - 10 Runs/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(mockSubmitPrediction).toHaveBeenCalledWith('demo', 'mock-jwt', {
        innings: 1,
        over: 1,
        bucket: '6-10',
      });
    });

    // Simulate backend prediction_locked event
    useMatchStore.getState().applyWsMessage({
      type: 'prediction_locked',
      matchId: 'demo',
      innings: 1,
      over: 1,
    });

    await waitFor(() => {
      expect(screen.getByText(/Over Locked/i)).toBeInTheDocument();
    });
  });
});
