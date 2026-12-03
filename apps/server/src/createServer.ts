import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createServer as createHttpServer, type Server as HttpServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import rateLimit from 'express-rate-limit';
import { GameRuleError } from './game';
import { GameManager } from './manager';
import { mountApiRoutes } from './api/routes';
import { mountMcpRoute } from './api/mcp';
import { registerSpectatorSocket } from './socket';
import type { AppServer } from './socket/types';

const { env } = process;
const currentDir = path.dirname(fileURLToPath(import.meta.url));

export interface ServerBundle {
  app: Express;
  server: HttpServer;
  io: AppServer;
  manager: GameManager;
}

export function createServer(options: {
  dbPath?: string;
  gmSecret?: string;
  enableTimer?: boolean;
} = {}): ServerBundle {
  const app = express();
  const server = createHttpServer(app);

  if (env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  const corsOrigin = env.CORS_ORIGIN || true;

  app.use((req, res, next) => {
    const origin = req.header('origin');
    if (origin && (corsOrigin === true || corsOrigin === origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-GM-Token, X-GM-Actor');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  const io: AppServer = new Server(server, {
    cors: { origin: corsOrigin },
  });

  const dbPath = options.dbPath ?? env.DB_PATH ?? '/data/monopoly.sqlite';
  const gmSecret = options.gmSecret ?? env.GM_SECRET ?? 'monopoly-gm-secret';
  const manager = new GameManager({
    dbPath,
    gmSecret,
    enableTimer: options.enableTimer,
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      activeGames: manager.activeGameCount(),
      maxConcurrentGames: 3,
    });
  });

  mountApiRoutes(app, manager);
  mountMcpRoute(app, manager);
  registerSpectatorSocket(io, manager);

  // Error handler for API and MCP routes.
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof GameRuleError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  if (env.NODE_ENV === 'production') {
    const clientDist = env.CLIENT_DIST || path.join(currentDir, '..', '..', 'client', 'dist');
    const staticLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 2000,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    });
    app.use(staticLimiter, express.static(clientDist));
    app.get(/^(?!\/api\/|\/mcp|\/socket\.io|\/skill\.md|\/openapi\.json|\/healthz).*/, staticLimiter, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return { app, server, io, manager };
}
