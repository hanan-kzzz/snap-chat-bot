import 'dotenv/config';
import path from 'node:path';

export interface BotConfig {
  geminiApiKey: string;
  geminiModel: string;
  botPersona: string;
  pollIntervalMs: number;
  dynamicDelay: boolean;
  minReplyDelayMs: number;
  maxReplyDelayMs: number;
  autoSend: boolean;
  headless: boolean;
  chatWithNewFriends: boolean;
  sendCameraSnap: boolean;
  fakeCameraFile?: string;
  snapEveryNReplies: number;
  allowedChats: string[];
  blockedChats: string[];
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

  const blockedChats = (process.env.BLOCKED_CHATS ?? '')
    .split(',')
    .map((entry) => {
      const trimmed = entry.trim();
      const match = trimmed.match(/\/web\/([a-zA-Z0-9-]+)/);
      return match ? match[1] : trimmed;
    })
    .filter(Boolean);

  const userDataDir = path.resolve(process.env.USER_DATA_DIR?.trim() || './.browser-profile');

  const minReplyDelayRaw = Number(process.env.MIN_REPLY_DELAY_MS ?? '1500');
  const minReplyDelayMs = Number.isFinite(minReplyDelayRaw) && minReplyDelayRaw >= 0
    ? minReplyDelayRaw
    : 1500;

  const maxReplyDelayRaw = Number(process.env.MAX_REPLY_DELAY_MS ?? '7000');
  const maxReplyDelayMs = Number.isFinite(maxReplyDelayRaw) && maxReplyDelayRaw >= minReplyDelayMs
    ? maxReplyDelayRaw
    : Math.max(7000, minReplyDelayMs);

  const snapEveryRaw = Number(process.env.SNAP_EVERY_N_REPLIES ?? '3');
  const snapEveryNReplies = Number.isFinite(snapEveryRaw) && snapEveryRaw >= 1
    ? Math.floor(snapEveryRaw)
    : 3;

  const fakeCameraFileRaw = process.env.FAKE_CAMERA_FILE?.trim();
  const fakeCameraFile = fakeCameraFileRaw ? path.resolve(fakeCameraFileRaw) : undefined;

  return {
    geminiApiKey,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    botPersona:
      process.env.BOT_PERSONA?.trim() ||
      'You are Skkaki, a 20-year-old graphic designer from China. Reply on Snapchat with a playful, flirty, and romantic vibe. Keep replies short (1-2 sentences), charming, warm, and natural.',
    pollIntervalMs,
    dynamicDelay: process.env.DYNAMIC_DELAY?.trim().toLowerCase() !== 'false',
    minReplyDelayMs,
    maxReplyDelayMs,
    autoSend: process.env.AUTO_SEND?.trim().toLowerCase() === 'true',
    headless: process.env.HEADLESS?.trim().toLowerCase() === 'true',
    chatWithNewFriends: process.env.CHAT_WITH_NEW_FRIENDS?.trim().toLowerCase() !== 'false',
    sendCameraSnap: process.env.SEND_CAMERA_SNAP?.trim().toLowerCase() === 'true',
    fakeCameraFile,
    snapEveryNReplies,
    allowedChats,
    blockedChats,
    userDataDir,
    storageStateBase64: process.env.SNAPCHAT_STORAGE_STATE_BASE64?.trim() || undefined,
  };
}
