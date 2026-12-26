import { GoogleGenAI } from '@google/genai';
import type { ZodSchema } from 'zod';
import { getEnv } from '../../config/env';
import type { AiProvider, AiTextResult, AiTokenUsage } from './ai.service';

function extractUsage(usageMetadata?: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}): AiTokenUsage | undefined {
  if (!usageMetadata) {
    return undefined;
  }
  return {
    promptTokens: usageMetadata.promptTokenCount,
    completionTokens: usageMetadata.candidatesTokenCount,
    totalTokens: usageMetadata.totalTokenCount,
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Gemini request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export class GeminiAiProvider implements AiProvider {
  public readonly name = 'gemini';
  private client: GoogleGenAI | null = null;
  private cachedApiKey: string | undefined;

  private getClient(): GoogleGenAI | null {
    const apiKey = getEnv().GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return null;
    }
    if (!this.client || this.cachedApiKey !== apiKey) {
      this.client = new GoogleGenAI({ apiKey });
      this.cachedApiKey = apiKey;
    }
    return this.client;
  }

  public isConfigured(): boolean {
    return Boolean(getEnv().GEMINI_API_KEY?.trim());
  }

  public async generateText(prompt: string, options: { timeoutMs: number }): Promise<AiTextResult> {
    const client = this.getClient();
    if (!client) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const model = getEnv().GEMINI_MODEL;
    const response = await withTimeout(
      client.models.generateContent({
        model,
        contents: prompt,
      }),
      options.timeoutMs,
    );

    const text = (response.text ?? '').trim();
    if (!text) {
      throw new Error('Gemini returned an empty text response');
    }

    return {
      text,
      usage: extractUsage(response.usageMetadata),
    };
  }

  public async generateStructured<T>(
    prompt: string,
    schema: ZodSchema<T>,
    options: { timeoutMs: number },
  ): Promise<{ data: T; usage?: AiTokenUsage }> {
    const client = this.getClient();
    if (!client) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const model = getEnv().GEMINI_MODEL;
    const response = await withTimeout(
      client.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      }),
      options.timeoutMs,
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Gemini returned an empty structured response');
    }

    const parsedJson = JSON.parse(rawText) as unknown;
    const data = schema.parse(parsedJson);

    return {
      data,
      usage: extractUsage(response.usageMetadata),
    };
  }
}

export const geminiProvider = new GeminiAiProvider();
