import { createServer, createApp } from './app';
import { connectDatabase, disconnectDatabase, registerDatabaseEvents } from './config/db';
import { env } from './config/env';
import { logger } from './utils/logger';
import { initSocket } from './sockets';
import { startScheduler } from './jobs/scheduler';
import { sttStatus } from './providers/stt';

async function main(): Promise<void> {
  registerDatabaseEvents();
  const app = createApp();
  await connectDatabase();
  const server = createServer(app);
  const io = initSocket(server);
  const scheduler = startScheduler();

  // Leave Node's dual-stack default in development for the Vite localhost proxy.
  server.listen({ port: env.PORT, host: env.isProduction ? '0.0.0.0' : undefined }, () => {
    logger.info(`MeetEase API listening on http://localhost:${env.PORT}`);
    logger.info(`API docs:        http://localhost:${env.PORT}/api/docs`);
    logger.info(`Health:          http://localhost:${env.PORT}/api/health`);
    logger.info(
      `Speech: ${sttStatus().label} · ` +
        `AI: ${env.llmConfigured ? 'configured' : 'not configured (heuristic analysis)'} · ` +
        `Email: ${env.emailConfigured ? 'configured' : 'not configured'}`,
    );
  });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}. Shutting down…`);
    if (scheduler) clearInterval(scheduler);
    void io.close(async () => {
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
  logger.error(
    err instanceof Error && /^(Frontend build is missing|Could not connect to configured MongoDB)/.test(err.message)
      ? err.message
      : 'Failed to start the API',
    err,
  );
  process.exit(1);
});
