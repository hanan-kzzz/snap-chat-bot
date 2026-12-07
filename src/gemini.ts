import { GoogleGenAI } from '@google/genai';

export interface ChatMessage {
  sender: 'me' | 'them';
  text: string;
}

export class GeminiReplyGenerator {
  private readonly ai: GoogleGenAI;
  private readonly model: string;
  private readonly persona: string;

  constructor(apiKey: string, model: string, persona: string) {
    this.ai = new GoogleGenAI({ apiKey });
    this.model = model;
    this.persona = persona;
  }

  private async generateWithFallback(prompt: string, temperature: number, maxOutputTokens: number): Promise<string> {
    const modelsToTry = Array.from(
      new Set([this.model, 'gemini-3.5-flash', 'gemini-3-flash-preview'])
    );

    let lastError: unknown;
    for (const modelName of modelsToTry) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await this.ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              systemInstruction: this.persona,
              temperature,
              maxOutputTokens,
            },
          });

          const text = response.text?.trim();
          if (text) {
            return text;
          }
          throw new Error(`Gemini (${modelName}) returned an empty response.`);
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message : String(err);
          const isTransient = /\b(503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand)\b/i.test(msg);
          const isNotFound = /\b(404|NOT_FOUND)\b/i.test(msg);

          if (isNotFound) break; // Try next fallback model immediately
          if (isTransient && attempt === 0) {
            await new Promise((res) => setTimeout(res, 1500));
            continue;
          }
          if (isTransient) break; // Try next fallback model
          throw err;
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async generateReply(chatName: string, history: ChatMessage[]): Promise<string> {
    const formattedHistory = history
      .slice(-12)
      .map((msg) => `${msg.sender === 'me' ? 'Me' : chatName}: ${msg.text}`)
      .join('\n');

    const prompt = [
      `Conversation with ${chatName}:`,
      formattedHistory,
      '',
      'Write the next reply as "Me". Output ONLY the reply text, with no quotes or prefixes.',
    ].join('\n');

    return this.generateWithFallback(prompt, 0.7, 150);
  }

  async generateIcebreaker(chatName: string): Promise<string> {
    const prompt = [
      `You just added ${chatName} back on Snapchat and there are no messages yet.`,
      'Write a short, charming, flirty opening message to start the conversation.',
      'Output ONLY the message text, with no quotes or prefixes.',
    ].join('\n');

    return this.generateWithFallback(prompt, 0.85, 120);
  }
}
