import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { AiService } from './ai.service';
import { defaultAiService } from './commentary.service';
import {
  buildModerationPrompt,
  ModerationDecisionSchema,
  type ModerationDecision,
} from './prompts/moderation.prompt';

const FALLBACK_BLOCKED_PATTERNS: Array<{ pattern: RegExp; category: ModerationDecision['category']; reason: string }> = [
  {
    pattern: /\b(fuck|shit|bitch|asshole|bastard|dick|cunt|slut|whore)\b/i,
    category: 'EXPLICIT_ABUSE',
    reason: 'Message contains explicit abusive language',
  },
  {
    pattern: /\b(kill you|murder|die|shoot you|bomb|attack you)\b/i,
    category: 'THREAT',
    reason: 'Message contains violent threats',
  },
  {
    pattern: /\b(idiot|moron|stupid|loser|trash|scum)\b/i,
    category: 'HARASSMENT',
    reason: 'Message contains harassment or personal attack',
  },
  {
    pattern: /(https?:\/\/\S+|free crypto|click here|buy now)/i,
    category: 'SPAM',
    reason: 'Message appears to be spam or promotional links',
  },
];

export class ModerationService {
  private readonly aiService: AiService;

  constructor(aiService: AiService) {
    this.aiService = aiService;
  }

  public async moderateMessage(text: string): Promise<ModerationDecision> {
    if (this.aiService.isConfigured()) {
      try {
        const prompt = buildModerationPrompt(text);
        const { data } = await this.aiService.generateStructured(prompt, ModerationDecisionSchema, {
          operation: 'chat_moderation',
          maxRetries: 1,
        });
        return data;
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          'AI moderation failed; applying fail-closed safe policy',
        );
        // Safe fallback policy: never silently approve when AI moderation fails
        throw new AppError(
          503,
          'MODERATION_UNAVAILABLE',
          'Chat moderation is temporarily unavailable. Please try again.',
        );
      }
    }

    // Deterministic fallback when GEMINI_API_KEY is not configured in local dev
    for (const rule of FALLBACK_BLOCKED_PATTERNS) {
      if (rule.pattern.test(text)) {
        return {
          allowed: false,
          category: rule.category,
          reason: rule.reason,
        };
      }
    }

    return {
      allowed: true,
      category: 'NONE',
      reason: 'Message passed deterministic safety check',
    };
  }
}

export const moderationService = new ModerationService(defaultAiService);
