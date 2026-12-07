import http from 'node:http';
import { loadConfig } from './config.js';
import { GeminiReplyGenerator } from './gemini.js';
import { SnapchatWebBot } from './snapchat.js';

async function main(): Promise<void> {
  const config = loadConfig();

  // Render Web Services require binding to process.env.PORT for health checks.
  let healthServer: http.Server | null = null;
  if (process.env.PORT) {
    const port = Number(process.env.PORT);
    healthServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok\n');
    });
    healthServer.listen(port, '0.0.0.0', () => {
      console.log(`Healthcheck server listening on port ${port}`);
    });
  }

  const gemini = new GeminiReplyGenerator(
    config.geminiApiKey,
    config.geminiModel,
    config.botPersona
  );
  const bot = new SnapchatWebBot(config, gemini);

  const shutdown = async () => {
    console.log('\nShutting down...');
    if (healthServer) {
      healthServer.close();
    }
    await bot.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await bot.start();
}

main().catch((err) => {
  console.error('Fatal error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
