import express, { Express } from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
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
import { ragStatus } from './services/ai/rag.service';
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
      crossOriginResourcePolicy: { policy: env.isProduction ? 'same-origin' : 'cross-origin' },
      strictTransportSecurity: env.isProduction && !env.cookieSecure ? false : undefined,
      contentSecurityPolicy: env.isProduction ? {
        directives: {
          connectSrc: ["'self'", ...env.corsOrigins.map((origin) => origin.replace(/^http/, 'ws'))],
          imgSrc: ["'self'", 'data:', 'https:'],
          mediaSrc: ["'self'", 'blob:'],
          upgradeInsecureRequests: env.cookieSecure ? [] : null,
        },
      } : false,
    }),
  );
  if (env.isProduction) {
    app.use('/api', (req, res, next) => {
      const { origin } = req.headers;
      if (origin && !env.corsOrigins.includes(origin)) {
        res.status(403).json({
          success: false,
          error: { code: 'CORS_BLOCKED', message: 'Origin is not allowed' },
        });
        return;
      }
      next();
    });
  }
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
    morgan(':method :status :response-time ms', {
      skip: () => env.isTest,
      stream: { write: (msg: string) => logger.debug(msg.trim()) },
    }),
  );
  app.get('/api/health', (_req, res) => {
    const connected = databaseReady();
    const ready = connected || !env.isProduction;
    res.set('Cache-Control', 'no-store').status(ready ? 200 : 503).json({
      success: ready,
      data: {
        status: ready ? 'ok' : 'unavailable',
        uptimeSec: Math.round(process.uptime()),
        environment: env.NODE_ENV,
        database: connected ? 'connected' : 'disconnected',
        features: {
          speech: sttStatus(),
          llm: llmStatus(),
          rag: ragStatus(),
          email: { configured: env.emailConfigured, provider: env.EMAIL_PROVIDER },
          storage: storageInfo(),
          jobs: jobStats(),
        },
      },
    });
  });
  app.use('/api', apiLimiter, (_req, res, next) => {
    if (env.isProduction) res.set('Cache-Control', 'no-store');
    next();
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

  app.use(['/api', '/socket.io'], notFoundHandler);

  if (env.SERVE_FRONTEND) {
    const dist = path.resolve(__dirname, '../../frontend/dist');
    const index = path.join(dist, 'index.html');
    if (!fs.existsSync(index)) throw new Error('Frontend build is missing. Run npm run build from the repository root.');

    app.use('/assets', express.static(path.join(dist, 'assets'), {
      index: false, redirect: false, maxAge: '1y', immutable: true,
    }), notFoundHandler);
    app.use(express.static(dist, { index: false, redirect: false, maxAge: 0 }));
    app.get('*', (req, res, next) => {
      // Browser navigation may refresh a React route. Missing files should
      // still return 404 rather than an HTML response with the wrong MIME type.
      if (path.extname(req.path) || (req.headers.accept && !req.accepts('html'))) return next();
      res.sendFile(index, { headers: { 'Cache-Control': 'no-cache' } }, (error) => {
        if (error) next(error);
      });
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export function createServer(app: Express = createApp()): http.Server {
  return http.createServer(app);
}
