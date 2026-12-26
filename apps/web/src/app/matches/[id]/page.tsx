'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BarChart3, MessageSquare, Radio, Sparkles, Trophy } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useMatchStream } from '@/hooks/use-match-stream';
import { Button } from '@/components/ui/button';
import { ScoreboardHeader } from '@/components/match/scoreboard-header';
import { ScorecardTables } from '@/components/match/scorecard-tables';
import { BallFeed } from '@/components/match/ball-feed';
import { PredictionsPanel } from '@/components/match/predictions-panel';
import { LeaderboardPanel } from '@/components/match/leaderboard-panel';
import { FanChatPanel } from '@/components/match/fan-chat-panel';
import { AskMatchPanel } from '@/components/match/ask-match-panel';
import { cn } from '@/lib/utils';

type TabKey = 'live' | 'scorecard' | 'predictions' | 'leaderboard' | 'fanzone';

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> =
  [
    { key: 'live', label: 'Live & Commentary', icon: Radio },
    { key: 'scorecard', label: 'Scorecard', icon: BarChart3 },
    { key: 'predictions', label: 'Predictions', icon: Sparkles },
    { key: 'leaderboard', label: 'Leaderboard', icon: Trophy },
    { key: 'fanzone', label: 'Fan Zone', icon: MessageSquare },
  ];

function MatchCentreContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const matchId = params.id;

  const urlTab = searchParams.get('tab') as TabKey | null;
  const [activeTab, setActiveTab] = useState<TabKey>(() =>
    urlTab && TABS.some((t) => t.key === urlTab) ? urlTab : 'live',
  );

  useEffect(() => {
    if (urlTab && TABS.some((t) => t.key === urlTab)) {
      setActiveTab(urlTab);
    }
  }, [urlTab]);

  useMatchStream(matchId);

  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: () => apiClient.getMatches(),
  });

  const match = matchesQuery.data?.matches.find((m) => m.id === matchId);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/">
            <ArrowLeft className="h-4 w-4" />
            Back to Matches
          </Link>
        </Button>
      </div>

      <ScoreboardHeader match={match} />

      <div
        role="tablist"
        aria-label="Match centre sections"
        className="flex gap-2 overflow-x-auto border-b border-border pb-2"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm',
                isActive
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-secondary/50 text-slate-300 hover:bg-secondary hover:text-white',
              )}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'live' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <BallFeed />
          </div>
          <div className="space-y-6">
            <PredictionsPanel matchId={matchId} fallbackInnings={match?.currentInnings ?? 1} />
            <LeaderboardPanel matchId={matchId} />
          </div>
        </div>
      )}

      {activeTab === 'scorecard' && <ScorecardTables matchId={matchId} />}

      {activeTab === 'predictions' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <PredictionsPanel matchId={matchId} fallbackInnings={match?.currentInnings ?? 1} />
          </div>
          <LeaderboardPanel matchId={matchId} />
        </div>
      )}

      {activeTab === 'leaderboard' && <LeaderboardPanel matchId={matchId} />}

      {activeTab === 'fanzone' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <FanChatPanel matchId={matchId} />
          <AskMatchPanel matchId={matchId} />
        </div>
      )}
    </div>
  );
}

export default function MatchCentrePage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-xl bg-card" />
          <div className="h-96 animate-pulse rounded-xl bg-card" />
        </div>
      }
    >
      <MatchCentreContent />
    </Suspense>
  );
}
