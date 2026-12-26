import type { ZodSchema } from 'zod';
import { getEnv } from '../../config/env';
import { logger } from '../../lib/logger';
import { metrics } from '../../lib/metrics';

export interface AiTokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AiTextResult {
  text: string;
  usage?: AiTokenUsage;
}

export interface AiProvider {
  readonly name: string;
  isConfigured(): boolean;
  generateText(prompt: string, options: { timeoutMs: number }): Promise<AiTextResult>;
  generateStructured<T>(
    prompt: string,
    schema: ZodSchema<T>,
    options: { timeoutMs: number },
  ): Promise<{ data: T; usage?: AiTokenUsage }>;
}

export interface AiCallOptions {
  operation: string;
  maxRetries?: number;
  timeoutMs?: number;
}

export class AiUnavailableError extends Error {
  constructor(message = 'AI provider is unavailable') {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

export class AiService {
  private provider: AiProvider;

  constructor(provider: AiProvider) {
    this.provider = provider;
  }

  public setProvider(provider: AiProvider): void {
    this.provider = provider;
  }

  public isConfigured(): boolean {
    return this.provider.isConfigured();
  }

  public async generateText(prompt: string, options: AiCallOptions): Promise<AiTextResult> {
    if (!this.provider.isConfigured()) {
      throw new AiUnavailableError(`AI provider '${this.provider.name}' is not configured`);
    }

    const env = getEnv();
    const timeoutMs = options.timeoutMs ?? env.AI_TIMEOUT_MS;
    const maxRetries = options.maxRetries ?? 2;

    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const start = performance.now();
      try {
        const result = await this.provider.generateText(prompt, { timeoutMs });
        const durationMs = Math.round(performance.now() - start);
        metrics.recordAiSuccess(options.operation, durationMs);
        logger.info(
          {
            provider: this.provider.name,
            operation: options.operation,
            attempt: attempt + 1,
            durationMs,
            usage: result.usage,
          },
          'ai_text_success',
        );
        return result;
      } catch (err) {
        lastError = err;
        metrics.incAiFailure();
        logger.warn(
          {
            provider: this.provider.name,
            operation: options.operation,
            attempt: attempt + 1,
            maxRetries: maxRetries + 1,
            err: err instanceof Error ? err.message : String(err),
          },
          'ai_text_attempt_failed',
        );
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
        }
      }
    }

    throw lastError instanceof Error ? lastError : new AiUnavailableError(String(lastError));
  }

  public async generateStructured<T>(
    prompt: string,
    schema: ZodSchema<T>,
    options: AiCallOptions,
  ): Promise<{ data: T; usage?: AiTokenUsage }> {
    if (!this.provider.isConfigured()) {
      throw new AiUnavailableError(`AI provider '${this.provider.name}' is not configured`);
    }

    const env = getEnv();
    const timeoutMs = options.timeoutMs ?? env.AI_TIMEOUT_MS;
    const maxRetries = options.maxRetries ?? 1;

    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const start = performance.now();
      try {
        const result = await this.provider.generateStructured(prompt, schema, { timeoutMs });
        logger.info(
          {
            provider: this.provider.name,
            operation: options.operation,
            attempt: attempt + 1,
            durationMs: Math.round(performance.now() - start),
            usage: result.usage,
          },
          'ai_structured_success',
        );
        return result;
      } catch (err) {
        lastError = err;
        logger.warn(
          {
            provider: this.provider.name,
            operation: options.operation,
            attempt: attempt + 1,
            err: err instanceof Error ? err.message : String(err),
          },
          'ai_structured_attempt_failed',
        );
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
        }
      }
    }

    throw lastError instanceof Error ? lastError : new AiUnavailableError(String(lastError));
  }
}
