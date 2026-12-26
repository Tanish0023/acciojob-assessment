import { z } from 'zod';

export const ModerationCategorySchema = z.enum([
  'NONE',
  'HARASSMENT',
  'THREAT',
  'HATE_SPEECH',
  'EXPLICIT_ABUSE',
  'PERSONAL_ATTACK',
  'SPAM',
]);

export const ModerationDecisionSchema = z.object({
  allowed: z.boolean(),
  category: ModerationCategorySchema,
  reason: z.string().min(1).max(200),
});

export type ModerationDecision = z.infer<typeof ModerationDecisionSchema>;

export function buildModerationPrompt(messageText: string): string {
  return `You are a strict live-sports fan chat moderator.

Analyze the following fan chat message and classify whether it is safe to publish.
Block any message containing:
- Harassment
- Threats or violence
- Hate speech or slurs
- Explicit abuse or profanity
- Targeted personal attacks
- Spam, phishing links, or malicious content

Return ONLY a JSON object with this exact shape:
{
  "allowed": boolean,
  "category": "NONE" | "HARASSMENT" | "THREAT" | "HATE_SPEECH" | "EXPLICIT_ABUSE" | "PERSONAL_ATTACK" | "SPAM",
  "reason": "short explanation"
}

Message to moderate:
${JSON.stringify(messageText)}`;
}
