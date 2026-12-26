'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { AlertCircle, Loader2, MessageSquare, Send } from 'lucide-react';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/context/auth-context';
import { useMatchStore } from '@/store/match-store';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';

export function FanChatPanel({ matchId }: { matchId: string }) {
  const { user, token, isAuthenticated } = useAuth();
  const { toast } = useToast();
  const chatMessages = useMatchStore((s) => s.chatMessages);

  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chatMessages.length]);

  const chatMutation = useMutation({
    mutationFn: (text: string) => apiClient.postChatMessage(matchId, token, text),
    onMutate: () => setChatError(null),
    onSuccess: () => {
      setChatInput('');
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to send message';
      setChatError(msg);
      if (err instanceof ApiClientError && (err.statusCode === 422 || err.statusCode === 429)) {
        toast({
          variant: 'error',
          title: err.statusCode === 429 ? 'Rate limit reached' : 'Message blocked by moderation',
          description: msg,
        });
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed || chatMutation.isPending) return;
    chatMutation.mutate(trimmed);
  };

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg text-white">
          <MessageSquare className="h-5 w-5 text-primary" />
          Fan Chat
        </CardTitle>
        <CardDescription>AI-moderated room · Max 5 messages / 10s</CardDescription>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3">
        <div
          role="log"
          aria-live="polite"
          aria-label="Fan chat messages"
          className="h-72 space-y-2 overflow-y-auto rounded-xl border border-border bg-background/60 p-3"
        >
          {chatMessages.length === 0 ? (
            <p className="py-16 text-center text-xs text-muted-foreground">
              No messages yet. Start the conversation!
            </p>
          ) : (
            chatMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-lg px-3 py-2 text-xs ${
                  msg.user.id && msg.user.id === user?.id
                    ? 'border border-primary/30 bg-primary/10'
                    : 'bg-secondary/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-primary">{msg.user.name}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="mt-1 break-words text-slate-200">{msg.text}</p>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        {chatError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-400"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{chatError}</span>
          </div>
        )}

        {!isAuthenticated ? (
          <Button asChild size="sm" variant="outline" className="w-full">
            <Link href="/login">Sign in as Fan to Chat</Link>
          </Button>
        ) : user?.role !== 'FAN' ? (
          <p className="text-center text-xs text-muted-foreground">
            Chat posting is restricted to FAN accounts.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="flex gap-2">
            <Input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Send a message (Enter to send)..."
              aria-label="Fan chat message"
              maxLength={500}
              disabled={chatMutation.isPending}
            />
            <Button
              type="submit"
              size="icon"
              aria-label="Send message"
              disabled={chatMutation.isPending || !chatInput.trim()}
            >
              {chatMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
