import { createServer, createApp } from './app';
import { connectDatabase, disconnectDatabase, registerDatabaseEvents } from './config/db';
import { env } from './config/env';
import { logger } from './utils/logger';
import { initSocket } from './sockets';
import { startScheduler } from './jobs/scheduler';

async function main(): Promise<void> {
  registerDatabaseEvents();
  await connectDatabase();

  const app = createApp();
  const server = createServer(app);
  const io = initSocket(server);
  const scheduler = startScheduler();

  server.listen(env.PORT, () => {
    logger.info(`MeetEase API listening on http://localhost:${env.PORT}`);
    logger.info(`API docs:        http://localhost:${env.PORT}/api/docs`);
    logger.info(`Health:          http://localhost:${env.PORT}/api/health`);
    logger.info(
      `Speech: ${env.sttConfigured ? 'configured' : 'not configured (browser STT fallback available)'} · ` +
        `AI: ${env.llmConfigured ? 'configured' : 'not configured (heuristic analysis)'} · ` +
        `Email: ${env.emailConfigured ? 'configured' : 'not configured'}`,
    );
  });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}. Shutting down…`);
    if (scheduler) clearInterval(scheduler);
    io.close();
    server.close(async () => {
      await disconnectDatabase().catch(() => undefined);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => logger.error('Unhandled rejection', reason));
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception', err);
    process.exit(1);
  });
}

void main().catch((err) => {
  logger.error('Failed to start the API', err);
  process.exit(1);
});
