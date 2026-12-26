export function buildAskMatchFormatPrompt(question: string, factualPayload: unknown, templateAnswer: string): string {
  return `You are a factual cricket match assistant.

Rewrite the authoritative database result into one concise, natural-language sentence answering the user's question.

Strict rules:
- Use ONLY the numbers, names, and status present in the Database Result below.
- Do NOT invent, estimate, or alter any numbers or player names.
- Return only one clear sentence.

User Question: ${JSON.stringify(question)}
Database Result: ${JSON.stringify(factualPayload)}
Reference Answer: ${JSON.stringify(templateAnswer)}`;
}
