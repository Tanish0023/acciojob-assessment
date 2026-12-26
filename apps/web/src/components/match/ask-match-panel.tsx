'use client';

import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertCircle, Bot, Loader2, Send } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'How many sixes have been hit?',
  'How many wickets have fallen?',
  'Who is bowling currently?',
];

export function AskMatchPanel({ matchId }: { matchId: string }) {
  const [questionInput, setQuestionInput] = useState('');
  const [history, setHistory] = useState<Array<{ question: string; answer: string }>>([]);
  const [askError, setAskError] = useState<string | null>(null);

  const askMutation = useMutation({
    mutationFn: (q: string) => apiClient.askMatch(matchId, q),
    onMutate: () => setAskError(null),
    onSuccess: (res, q) => {
      setHistory((prev) => [{ question: q, answer: res.answer }, ...prev].slice(0, 12));
      setQuestionInput('');
    },
    onError: (err) => {
      setAskError(err instanceof Error ? err.message : 'Unable to answer question');
    },
  });

  const handleAsk = (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || askMutation.isPending) return;
    askMutation.mutate(trimmed);
  };

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg text-white">
          <Bot className="h-5 w-5 text-primary" />
          Ask the Match
        </CardTitle>
        <CardDescription>Database-grounded cricket Q&amp;A</CardDescription>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested questions">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => handleAsk(q)}
              disabled={askMutation.isPending}
              className="cursor-pointer rounded-full border border-border bg-secondary/60 px-2.5 py-1 text-xs text-slate-200 transition-colors hover:border-primary/60 hover:text-white disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAsk(questionInput);
          }}
          className="flex gap-2"
        >
          <Input
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            placeholder="Ask a match question..."
            aria-label="Ask the match a question"
            maxLength={300}
            disabled={askMutation.isPending}
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Submit question"
            disabled={askMutation.isPending || !questionInput.trim()}
          >
            {askMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </form>

        {askError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-400"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{askError}</span>
          </div>
        )}

        <div className="max-h-64 space-y-2.5 overflow-y-auto pr-1">
          {history.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Tap a suggested question or ask about runs, wickets, boundaries, or run rate.
            </p>
          ) : (
            history.map((item, idx) => (
              <div key={idx} className="rounded-xl border border-border bg-background/60 p-3 text-xs">
                <p className="font-semibold text-primary">Q: {item.question}</p>
                <p className="mt-1 text-slate-200">{item.answer}</p>
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}
