import 'dotenv/config';
import path from 'node:path';
import { chromium } from 'playwright';

async function main(): Promise<void> {
  const userDataDir = path.resolve(process.env.USER_DATA_DIR?.trim() || './.browser-profile');
  console.log(`Reading session from: ${userDataDir}`);

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto('https://web.snapchat.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    if (page.url().includes('accounts.snapchat.com')) {
      console.error('Not logged in yet! Run "npm run dev" locally and log into Snapchat first.');
      process.exitCode = 1;
      return;
    }

    const state = await context.storageState();
    const base64 = Buffer.from(JSON.stringify(state), 'utf8').toString('base64');

    console.log('\n=== Copy this value into Render -> Environment -> SNAPCHAT_STORAGE_STATE_BASE64 ===\n');
    console.log(base64);
    console.log('\n==================================================================================\n');
  } finally {
    await context.close();
  }
}

main().catch((err) => {
  console.error('Export failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
