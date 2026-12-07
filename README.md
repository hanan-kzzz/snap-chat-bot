# Snapchat Web AI Reply Bot

A local Node.js + TypeScript + Playwright bot that monitors [Snapchat Web](https://web.snapchat.com/) and generates replies using the Google Gemini API (`@google/genai`).

> **Important:** Automating personal Snapchat accounts violates Snapchat's Terms of Service and may trigger account locks, CAPTCHAs, or bans. Use at your own risk.

## Local Setup

1. **Install dependencies & Chromium**:
   ```bash
   npm install
   npx playwright install chromium
   ```

2. **Configure `.env`**:
   Copy `.env.example` to `.env` and set `GEMINI_API_KEY`.
   - `AUTO_SEND=true` sends replies automatically; `false` drafts them in the box.
   - `HEADLESS=false` opens a visible browser window (required for initial login).

3. **Run**:
   ```bash
   npm run dev
   ```
   Log in manually in the browser window. Your session is saved in `./.browser-profile`.

---

## Hosting on a Server (24/7)

Because this bot keeps a live Chromium browser session open, it requires an **always-on VPS/VM or container with persistent storage** (e.g., Ubuntu VPS on DigitalOcean, Hetzner, AWS EC2, Oracle Cloud, or Railway with a persistent volume) — serverless platforms like Vercel or Netlify Functions cannot host persistent browser sessions.

### Step 1: Log in once locally
Run `npm run dev` on your PC with `HEADLESS=false` and log into `web.snapchat.com`. This saves your authenticated session inside `.browser-profile/`.

### Option A: Ubuntu / Linux VPS + PM2
1. Copy the project (including `.env` and `.browser-profile/`) to your server.
2. Set `HEADLESS=true` in `.env` on the server.
3. Install dependencies, Chromium system libs, and build:
   ```bash
   npm ci
   npx playwright install --with-deps chromium
   npm run build
   ```
4. Run 24/7 with PM2:
   ```bash
   npm install -g pm2
   pm2 start dist/index.js --name snap-bot
   pm2 save
   pm2 startup
   ```

### Option B: Docker
1. Build the image:
   ```bash
   docker build -t snap-bot .
   ```
2. Run with your `.env` and `.browser-profile` mounted:
   ```bash
   docker run -d --name snap-bot --restart unless-stopped \
     --env-file .env \
     -e HEADLESS=true \
     -v "$(pwd)/.browser-profile:/app/.browser-profile" \
     snap-bot
   ```

## Scripts

- `npm run dev` — Run directly with `tsx`
- `npm run typecheck` — Type-check TypeScript without emitting
- `npm run build` — Compile to `dist/`
- `npm start` — Run compiled JS from `dist/`
