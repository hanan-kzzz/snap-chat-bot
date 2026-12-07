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

    const response = await this.ai.models.generateContent({
      model: this.model,
      contents: prompt,
      config: {
        systemInstruction: this.persona,
        temperature: 0.7,
        maxOutputTokens: 150,
      },
    });

    const text = response.text?.trim();
    if (!text) {
      throw new Error('Gemini returned an empty response.');
    }

    return text;
  }

  async generateIcebreaker(chatName: string): Promise<string> {
    const prompt = [
      `You just added ${chatName} back on Snapchat and there are no messages yet.`,
      'Write a short, charming, flirty opening message to start the conversation.',
      'Output ONLY the message text, with no quotes or prefixes.',
    ].join('\n');

    const response = await this.ai.models.generateContent({
      model: this.model,
      contents: prompt,
      config: {
        systemInstruction: this.persona,
        temperature: 0.85,
        maxOutputTokens: 120,
      },
    });

    const text = response.text?.trim();
    if (!text) {
      throw new Error('Gemini returned an empty response.');
    }

    return text;
  }
}
