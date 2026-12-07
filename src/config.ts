import 'dotenv/config';
import path from 'node:path';

export interface BotConfig {
  geminiApiKey: string;
  geminiModel: string;
  botPersona: string;
  pollIntervalMs: number;
  autoSend: boolean;
  headless: boolean;
  chatWithNewFriends: boolean;
  allowedChats: string[];
  userDataDir: string;
  storageStateBase64?: string;
}

export function loadConfig(): BotConfig {
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!geminiApiKey || geminiApiKey === 'your_gemini_api_key_here') {
    throw new Error(
      'Missing GEMINI_API_KEY. Copy .env.example to .env and set your Google Gemini API key.'
    );
  }

  const pollIntervalRaw = Number(process.env.POLL_INTERVAL_MS ?? '4000');
  const pollIntervalMs = Number.isFinite(pollIntervalRaw) && pollIntervalRaw >= 1500
    ? pollIntervalRaw
    : 4000;

  const allowedChats = (process.env.ALLOWED_CHATS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

  const userDataDir = path.resolve(process.env.USER_DATA_DIR?.trim() || './.browser-profile');

  return {
    geminiApiKey,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    botPersona:
      process.env.BOT_PERSONA?.trim() ||
      'You are Skkaki, a 20-year-old graphic designer from China. Reply on Snapchat with a playful, flirty, and romantic vibe. Keep replies short (1-2 sentences), charming, warm, and natural.',
    pollIntervalMs,
    autoSend: process.env.AUTO_SEND?.trim().toLowerCase() === 'true',
    headless: process.env.HEADLESS?.trim().toLowerCase() === 'true',
    chatWithNewFriends: process.env.CHAT_WITH_NEW_FRIENDS?.trim().toLowerCase() !== 'false',
    allowedChats,
    userDataDir,
    storageStateBase64: process.env.SNAPCHAT_STORAGE_STATE_BASE64?.trim() || undefined,
  };
}
