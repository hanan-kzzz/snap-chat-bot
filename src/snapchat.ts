import fs from 'node:fs';
import path from 'node:path';
import { Browser, BrowserContext, Locator, Page, chromium } from 'playwright';
import { BotConfig } from './config.js';
import { ChatMessage, GeminiReplyGenerator } from './gemini.js';

function randomBetween(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Semantic selectors for Snapchat Web (web.snapchat.com).
 * Snapchat Web updates its hashed CSS classes frequently, so these selectors
 * rely on ARIA roles and attributes where possible. Update them if the UI changes.
 */
const SELECTORS = {
  messageInput: '[role="textbox"][contenteditable="true"], div[contenteditable="true"]',
  cameraButton:
    'button[aria-label*="Camera" i], button[aria-label*="Snap" i], button[title*="Camera" i], button[title*="Snap" i], [data-testid*="camera" i], [data-testid*="snap" i]',
  shutterButton:
    'button[aria-label*="Take" i], button[aria-label*="Capture" i], button[aria-label*="Snap" i], [data-testid*="shutter" i]',
  sendSnapButton: 'button[aria-label*="Send" i], button:has-text("Send"), [data-testid*="send" i]',
  fileInput: 'input[type="file"]',
  captchaOrChallenge: 'iframe[src*="arkose"], iframe[src*="captcha"], iframe[src*="recaptcha"]',
};

export class SnapchatWebBot {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private running = false;
  private readonly lastHandledByChat = new Map<string, string>();
  private readonly greetedNewFriends = new Set<string>();
  private readonly replyCountByChat = new Map<string, number>();
  private readonly sidebarCooldown = new Map<string, number>();
  private readonly blockedSidebarLabels = new Set<string>();
  private lastClickedSidebarLabel = '';
  private lastStatusLog = '';

  constructor(
    private readonly config: BotConfig,
    private readonly gemini: GeminiReplyGenerator
  ) {}

  async start(): Promise<void> {
    const launchArgs = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-extensions',
      '--js-flags=--max-old-space-size=256',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
    ];

    if (this.config.fakeCameraFile) {
      launchArgs.push(`--use-file-for-fake-video-capture=${this.config.fakeCameraFile}`);
      console.log(`Using fake camera file: ${this.config.fakeCameraFile}`);
    }

    if (this.config.storageStateBase64) {
      console.log(`Launching browser (headless=${this.config.headless}) with SNAPCHAT_STORAGE_STATE_BASE64`);
      const stateJson = Buffer.from(this.config.storageStateBase64, 'base64').toString('utf8');
      const storageState = JSON.parse(stateJson);
      this.browser = await chromium.launch({
        headless: this.config.headless,
        args: launchArgs,
      });
      this.context = await this.browser.newContext({
        viewport: { width: 1280, height: 800 },
        storageState,
      });
    } else {
      console.log(`Launching browser (headless=${this.config.headless}) with profile: ${this.config.userDataDir}`);
      this.context = await chromium.launchPersistentContext(this.config.userDataDir, {
        headless: this.config.headless,
        viewport: { width: 1280, height: 800 },
        args: launchArgs,
      });
    }

    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    await this.page.goto('https://web.snapchat.com/', { waitUntil: 'domcontentloaded' });

    console.log('');
    console.log('=== Snapchat Web Bot Started ===');
    console.log('1. If you are not logged in, log in manually in the browser window.');
    console.log('2. Open a chat you want the bot to monitor (or set ALLOWED_CHATS in .env).');
    console.log(
      `3. Mode: ${
        this.config.autoSend
          ? 'AUTO_SEND=true (replies will be sent automatically)'
          : 'AUTO_SEND=false (drafts will be typed into the box for your review)'
      }`
    );
    console.log('Press Ctrl+C in this terminal to stop.');
    console.log('');

    this.running = true;
    await this.pollLoop();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.context) {
      await this.context.close();
      this.context = null;
      this.page = null;
    }
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
    console.log('Bot stopped.');
  }

  private async pollLoop(): Promise<void> {
    while (this.running && this.page) {
      try {
        await this.tick(this.page);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (this.running) {
          console.error(`[Poll Error] ${message}`);
        }
      }

      if (!this.running) break;
      const waitMs = this.config.dynamicDelay
        ? randomBetween(
            Math.max(1500, Math.round(this.config.pollIntervalMs * 0.7)),
            Math.round(this.config.pollIntervalMs * 1.6)
          )
        : this.config.pollIntervalMs;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  private logStatus(msg: string): void {
    if (msg !== this.lastStatusLog) {
      this.lastStatusLog = msg;
      console.log(msg);
    }
  }

  private async getVisibleChatInput(page: Page) {
    const inputs = page.locator(SELECTORS.messageInput);
    const count = await inputs.count();
    for (let i = count - 1; i >= 0; i--) {
      const candidate = inputs.nth(i);
      const box = await candidate.boundingBox().catch(() => null);
      if (box && box.width > 100 && box.height > 10 && box.y > 200) {
        return { locator: candidate, box };
      }
    }
    return null;
  }

  private async tick(page: Page): Promise<void> {
    if (page.url().includes('accounts.snapchat.com')) {
      this.logStatus(
        '[Auth Required] Snapchat is on the login page. Run "npm run export-session" locally and set SNAPCHAT_STORAGE_STATE_BASE64 on Render.'
      );
      return;
    }

    // Pause if a verification/CAPTCHA challenge is present so the user can handle it manually.
    const hasChallenge = (await page.locator(SELECTORS.captchaOrChallenge).count()) > 0;
    if (hasChallenge) {
      this.logStatus('[Paused] Verification/CAPTCHA detected. Please complete it manually in the browser.');
      return;
    }

    const inputInfo = await this.getVisibleChatInput(page);

    // If no chat is open, or the current chat doesn't need a reply, scan sidebar for unread chats.
    if (!inputInfo) {
      const opened = await this.openNextUnreadChat(page);
      if (!opened) {
        this.logStatus('[Waiting] No open chat or unread "New Chat" found in sidebar.');
        return;
      }
      await page.waitForTimeout(800);
    }

    const activeInput = await this.getVisibleChatInput(page);
    if (!activeInput) {
      this.logStatus('[Waiting] No open chat input box detected yet.');
      return;
    }

    const { locator: inputBox, box: inputRect } = activeInput;
    const chatName = await this.getActiveChatName(page, inputRect.x);
    if (this.isChatBlocked(page.url(), chatName)) {
      this.logStatus(`[Blocked] Ignoring chat "${chatName}" (${page.url()}).`);
      if (this.lastClickedSidebarLabel) {
        this.blockedSidebarLabels.add(this.lastClickedSidebarLabel.toLowerCase());
      }
      const opened = await this.openNextUnreadChat(page);
      if (opened) await page.waitForTimeout(800);
      return;
    }
    if (!this.isChatAllowed(chatName)) {
      this.logStatus(`[Skipped] Chat "${chatName}" is not in ALLOWED_CHATS.`);
      const opened = await this.openNextUnreadChat(page);
      if (opened) await page.waitForTimeout(800);
      return;
    }

    const history = await this.readRecentMessages(page, inputRect.x, inputRect.y);
    if (history.length === 0) {
      if (this.config.chatWithNewFriends && !this.greetedNewFriends.has(chatName)) {
        if (!this.config.autoSend) {
          const currentDraft = (await inputBox.innerText().catch(() => '')).trim();
          if (currentDraft.length > 0) return;
        }

        this.lastStatusLog = '';
        console.log(`[${chatName}] New add-back friend with no messages yet. Generating opener...`);
        const opener = await this.gemini.generateIcebreaker(chatName);
        this.greetedNewFriends.add(chatName);
        await this.deliverMessage(page, inputBox, chatName, opener, 'opener');
        return;
      }

      this.logStatus(`[${chatName}] Chat is open, but no messages were detected in the pane yet.`);
      await this.openNextUnreadChat(page);
      return;
    }

    const latest = history[history.length - 1];
    if (latest.sender !== 'them') {
      const opened = await this.openNextUnreadChat(page);
      if (!opened) {
        this.logStatus(
          `[${chatName}] Latest message is from you ("${latest.text.slice(0, 40)}"). Waiting for unread chats...`
        );
      }
      return;
    }

    const fingerprint = `${history.length}:${latest.text}`;
    if (this.lastHandledByChat.get(chatName) === fingerprint) {
      await this.openNextUnreadChat(page);
      return;
    }

    // Avoid overwriting text the user is currently typing in draft mode.
    if (!this.config.autoSend) {
      const currentDraft = (await inputBox.innerText().catch(() => '')).trim();
      if (currentDraft.length > 0) {
        this.logStatus(`[${chatName}] Input box already has text ("${currentDraft.slice(0, 30)}"). Press Enter to send or clear it.`);
        return;
      }
    }

    this.lastStatusLog = '';
    console.log(`[${chatName}] New message: "${latest.text}"`);
    const reply = await this.gemini.generateReply(chatName, history);
    this.lastHandledByChat.set(chatName, fingerprint);
    await this.deliverMessage(page, inputBox, chatName, reply, 'reply');

    if (this.config.sendCameraSnap && this.config.autoSend) {
      const count = (this.replyCountByChat.get(chatName) ?? 0) + 1;
      this.replyCountByChat.set(chatName, count);
      const askedForSnap = /\b(snap|selfie|pic|photo|streaks?)\b/i.test(latest.text);
      if (askedForSnap || count % this.config.snapEveryNReplies === 0) {
        await this.trySendCameraSnap(page, chatName);
      }
    }
  }

  private async trySendCameraSnap(page: Page, chatName: string): Promise<void> {
    try {
      const photosDir = path.resolve('photos and videos');
      const files = fs.existsSync(photosDir)
        ? fs
            .readdirSync(photosDir)
            .filter((f) => /\.(png|jpe?g|webp|mp4)$/i.test(f))
            .map((f) => path.join(photosDir, f))
        : [];

      if (files.length > 0) {
        const chosen = files[randomBetween(0, files.length - 1)];

        // 1a. Click the Gallery/Upload button on the right side of the "Send a chat" bar
        const activeInput = await this.getVisibleChatInput(page);
        if (activeInput) {
          const galleryBtnIndex = await page.evaluate(
            ({ boxX, boxY, boxH }) => {
              const buttons = Array.from(document.querySelectorAll('button'));
              let bestIdx = -1;
              let maxLeft = -1;
              buttons.forEach((btn, idx) => {
                const r = btn.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) return;
                // Same horizontal row as the chat input, to the right of the input start
                if (r.left > boxX && Math.abs(r.top + r.height / 2 - (boxY + boxH / 2)) < 35) {
                  if (r.left > maxLeft) {
                    maxLeft = r.left;
                    bestIdx = idx;
                  }
                }
              });
              return bestIdx;
            },
            {
              boxX: activeInput.box.x,
              boxY: activeInput.box.y,
              boxH: activeInput.box.height,
            }
          );

          if (galleryBtnIndex >= 0) {
            console.log(`[${chatName}] Clicking gallery button to upload: ${path.basename(chosen)}`);
            const galleryBtn = page.locator('button').nth(galleryBtnIndex);
            const [fileChooser] = await Promise.all([
              page.waitForEvent('filechooser', { timeout: 4000 }).catch(() => null),
              galleryBtn.click(),
            ]);

            if (fileChooser) {
              await fileChooser.setFiles(chosen);
              await page.waitForTimeout(2000);
              await this.submitUploadedMedia(page);
              console.log(`[${chatName}] Sent photo/video!`);
              return;
            }
          }
        }

        // 1b. Fallback: use the last <input type="file"> in the DOM (chat input is usually last)
        const fileInput = page.locator(SELECTORS.fileInput).last();
        if ((await fileInput.count()) > 0) {
          console.log(`[${chatName}] Uploading media via file input: ${path.basename(chosen)}`);
          await fileInput.setInputFiles(chosen);
          await page.waitForTimeout(2000);
          await this.submitUploadedMedia(page);
          console.log(`[${chatName}] Sent photo/video!`);
          return;
        }
      }

      // 2. Fallback: try Snapchat Web virtual camera Snap flow
      const camBtn = page.locator(SELECTORS.cameraButton).first();
      if ((await camBtn.count()) === 0 || !(await camBtn.isVisible().catch(() => false))) {
        const nearbyButtons = await page.evaluate(() => {
          return Array.from(document.querySelectorAll('button'))
            .map((b) => ({
              aria: b.getAttribute('aria-label'),
              title: b.getAttribute('title'),
              testid: b.getAttribute('data-testid'),
              text: (b.textContent ?? '').trim().slice(0, 20),
            }))
            .filter((b) => b.aria || b.title || b.testid || b.text);
        }).catch(() => []);
        console.warn(
          `[${chatName}] Camera/upload button not found; skipping Snap. Visible buttons: ${JSON.stringify(nearbyButtons.slice(0, 12))}`
        );
        return;
      }

      console.log(`[${chatName}] Opening virtual camera to send a Snap...`);
      await camBtn.click();
      await page.waitForTimeout(1200);

      const shutter = page.locator(SELECTORS.shutterButton).first();
      if ((await shutter.count()) === 0) {
        console.warn(`[${chatName}] Shutter button not found; skipping Snap.`);
        return;
      }
      await shutter.click();
      await page.waitForTimeout(900);

      const sendBtn = page.locator(SELECTORS.sendSnapButton).last();
      if ((await sendBtn.count()) === 0) {
        console.warn(`[${chatName}] Send Snap button not found; skipping Snap.`);
        return;
      }
      await sendBtn.click();
      console.log(`[${chatName}] Sent virtual-camera Snap!`);
    } catch (err) {
      console.warn(`[${chatName}] Snap send failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  private async submitUploadedMedia(page: Page): Promise<void> {
    await page.waitForTimeout(1000);
    const sendBtn = page
      .locator('button[type="submit"], button[aria-label*="Send" i], button:has-text("Send"), [data-testid*="send" i]')
      .last();
    if ((await sendBtn.count()) > 0 && (await sendBtn.isVisible().catch(() => false))) {
      await sendBtn.click();
      await page.waitForTimeout(1200);
      return;
    }

    const activeInput = await this.getVisibleChatInput(page);
    if (activeInput) {
      await activeInput.locator.focus();
      await page.waitForTimeout(300);
    }
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
  }

  private async deliverMessage(
    page: Page,
    inputBox: Locator,
    chatName: string,
    text: string,
    kind: 'reply' | 'opener'
  ): Promise<void> {
    await inputBox.click();

    if (this.config.dynamicDelay) {
      const readPauseMs = randomBetween(
        this.config.minReplyDelayMs,
        Math.min(
          this.config.maxReplyDelayMs,
          this.config.minReplyDelayMs + text.length * randomBetween(35, 65)
        )
      );
      console.log(`[${chatName}] Waiting ${(readPauseMs / 1000).toFixed(1)}s before typing ${kind}...`);
      await page.waitForTimeout(readPauseMs);
      await inputBox.pressSequentially(text, { delay: randomBetween(30, 65) });
      await page.waitForTimeout(randomBetween(300, 900));
    } else {
      await inputBox.fill(text);
    }

    if (this.config.autoSend) {
      await page.keyboard.press('Enter');
      console.log(`[${chatName}] Sent ${kind}: "${text}"`);
    } else {
      console.log(`[${chatName}] Drafted ${kind} (press Enter in browser to send): "${text}"`);
    }
  }

  private async openNextUnreadChat(page: Page): Promise<boolean> {
    // In draft mode, don't switch away if there is already unsent text in the input box.
    if (!this.config.autoSend) {
      const activeInput = await this.getVisibleChatInput(page);
      if (activeInput) {
        const currentDraft = (await activeInput.locator.innerText().catch(() => '')).trim();
        if (currentDraft.length > 0) return false;
      }
    }

    const now = Date.now();
    const includeNewFriends = this.config.chatWithNewFriends;
    const candidates = await page.evaluate((checkNewFriends) => {
      const items = Array.from(document.querySelectorAll('[role="listitem"]'));
      const matches: { index: number; label: string; href: string }[] = [];

      items.forEach((el, index) => {
        const rect = el.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 30 || rect.left > 420) return;
        const text = (el.textContent ?? '').trim();
        const isUnread = /\b(New Chat|New Chats and Snaps)\b/i.test(text);
        const isNewFriend =
          checkNewFriends && /\b(Say Hi!?|New Friend|Tap to chat|Added you|Just added)\b/i.test(text);

        if (isUnread || isNewFriend) {
          const firstLine = (el as HTMLElement).innerText?.split('\n')[0]?.trim() || text.slice(0, 30);
          const href = el.getAttribute('href') || el.querySelector('a[href]')?.getAttribute('href') || '';
          matches.push({ index, label: firstLine, href });
        }
      });

      return matches;
    }, includeNewFriends).catch(() => [] as { index: number; label: string; href: string }[]);

    for (const item of candidates) {
      if (this.blockedSidebarLabels.has(item.label.toLowerCase())) continue;
      if (this.isChatBlocked(item.href, item.label)) continue;
      if (!this.isChatAllowed(item.label)) continue;
      const lastTried = this.sidebarCooldown.get(item.label) ?? 0;
      if (now - lastTried < 20_000) continue;

      this.sidebarCooldown.set(item.label, now);
      this.lastClickedSidebarLabel = item.label;
      console.log(`[Sidebar] Opening unread chat: "${item.label}"`);
      await page.locator('[role="listitem"]').nth(item.index).click();
      return true;
    }

    return false;
  }

  private isChatBlocked(urlOrHref: string, chatName: string): boolean {
    if (this.config.blockedChats.length === 0) {
      return false;
    }
    const normalizedUrl = urlOrHref.toLowerCase();
    const normalizedName = chatName.toLowerCase();
    return this.config.blockedChats.some((blocked) => {
      const b = blocked.toLowerCase();
      return (normalizedUrl && normalizedUrl.includes(b)) || normalizedName.includes(b);
    });
  }

  private isChatAllowed(chatName: string): boolean {
    if (this.config.allowedChats.length === 0) {
      return true;
    }
    const normalized = chatName.toLowerCase();
    return this.config.allowedChats.some((allowed) => normalized.includes(allowed.toLowerCase()));
  }

  private async getActiveChatName(page: Page, boxX: number): Promise<string> {
    const name = await page.evaluate((x) => {
      const candidates = Array.from(
        document.querySelectorAll('h1, h2, h3, [role="heading"], header span, header div')
      );
      for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        // Must be in the chat pane (aligned with or right of the message input) and near the top
        if (rect.left < x - 60 || rect.top > 120) continue;
        const text = (el.textContent ?? '').trim();
        if (
          text &&
          text.length <= 50 &&
          !/^(ME|Snapchat|Today|Yesterday|Chat|Send a chat)$/i.test(text)
        ) {
          return text;
        }
      }
      return '';
    }, boxX).catch(() => '');

    return name || 'Friend';
  }

  private async readRecentMessages(
    page: Page,
    boxX: number,
    boxY: number
  ): Promise<ChatMessage[]> {
    const messages = await page.evaluate(
      ({ x, y }) => {
        const results: { sender: 'me' | 'them'; text: string }[] = [];
        const seen = new Set<string>();

        // Query leaf-ish text elements inside the open chat pane (right of sidebar, above input box)
        const nodes = Array.from(
          document.querySelectorAll('[data-testid="message-text"], [dir="auto"], span, p')
        );

        for (const el of nodes) {
          if (el.children.length > 0) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (rect.left < x - 60 || rect.top < 75 || rect.bottom > y - 4) continue;

          const text = (el.textContent ?? '').trim();
          if (!text) continue;
          if (
            /^(Delivered|Opened|Received|New Snap|Tap to view|Today|Yesterday|ME|Send a chat|Saved|Unsaved)$/i.test(
              text
            )
          ) {
            continue;
          }

          const key = `${Math.round(rect.top)}:${text}`;
          if (seen.has(key)) continue;
          seen.add(key);

          // Walk up a few levels to see if this message block has a "ME" sender header
          let isMe = false;
          let cur: HTMLElement | null = el.parentElement;
          for (let depth = 0; depth < 6 && cur; depth++) {
            const curRect = cur.getBoundingClientRect();
            if (curRect.height > 260) break;
            const firstLine = (cur.innerText ?? '').split('\n')[0]?.trim() ?? '';
            if (/^ME$/i.test(firstLine)) {
              isMe = true;
              break;
            }
            cur = cur.parentElement;
          }

          results.push({
            sender: isMe ? 'me' : 'them',
            text,
          });
        }

        return results.slice(-15);
      },
      { x: boxX, y: boxY }
    ).catch(() => [] as ChatMessage[]);

    return messages;
  }
}
