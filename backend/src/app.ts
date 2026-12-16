import express, { Express } from 'express';
import http from 'node:http';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { databaseReady } from './config/db';
import { apiLimiter } from './middleware/rateLimit';
import { errorHandler, notFoundHandler } from './middleware/error';
import { logger } from './utils/logger';
import { storageInfo } from './services/storage.service';
import { llmStatus } from './providers/llm';
import { sttStatus } from './providers/stt';
import { jobStats } from './jobs/runner';
import { openApiSpec } from './docs/openapi';

import authRoutes from './routes/auth.routes';
import meetingRoutes from './routes/meeting.routes';
import taskRoutes from './routes/task.routes';
import notificationRoutes from './routes/notification.routes';
import folderRoutes from './routes/folder.routes';
import analyticsRoutes from './routes/analytics.routes';
import searchRoutes from './routes/search.routes';
import invitationRoutes from './routes/invitation.routes';
import publicRoutes from './routes/public.routes';

export function createApp(): Express {
  const app = express();

  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: env.isProduction ? undefined : false,
    }),
  );
  app.use(
    cors({
      origin: env.corsOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());
  app.use(
    morgan(env.isTest ? 'tiny' : 'dev', {
      skip: () => env.isTest,
      stream: { write: (msg: string) => logger.debug(msg.trim()) },
    }),
  );
  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      data: {
        status: 'ok',
        uptimeSec: Math.round(process.uptime()),
        environment: env.NODE_ENV,
        database: databaseReady() ? 'connected' : 'disconnected',
        features: {
          speech: sttStatus(),
          llm: llmStatus(),
          email: { configured: env.emailConfigured },
          storage: storageInfo(),
          jobs: jobStats(),
        },
      },
    });
  });

  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, { customSiteTitle: 'MeetEase API' }));
  app.get('/api/docs.json', (_req, res) => res.json(openApiSpec));

  app.use('/api/auth', authRoutes);
  app.use('/api/meetings', meetingRoutes);
  app.use('/api/tasks', taskRoutes);
  // Spec-compatible alias so `/api/action-items/:id` works too.
  app.use('/api/action-items', taskRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/folders', folderRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/ai', searchRoutes);
  app.use('/api/invitations', invitationRoutes);
  app.use('/api/public', publicRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export function createServer(app: Express = createApp()): http.Server {
  return http.createServer(app);
}
