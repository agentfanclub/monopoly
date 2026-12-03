import type { Express, NextFunction, Request, Response } from 'express';
import type { AgentActionPayload, GameConfig } from '@monopoly/shared';
import { GameRuleError } from '../game';
import { MAX_CONCURRENT_GAMES, type GameManager, type GmInterventionPayload } from '../manager';
import { renderSkillMarkdown } from './skillDoc';
import { buildOpenApiSpec } from './openapi';

const extractBearer = (req: Request): string | undefined => {
  const header = req.header('authorization');
  if (!header) return undefined;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : undefined;
};

const extractGmToken = (req: Request): string | undefined => (
  req.header('x-gm-token')?.trim() || extractBearer(req)
);

const extractGmActor = (req: Request): string => (
  req.header('x-gm-actor')?.trim() || 'Human GM'
);

const requestBaseUrl = (req: Request): string => {
  const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
  const host = req.header('x-forwarded-host') || req.get('host') || 'localhost:8080';
  return `${proto}://${host}`;
};

const wrap = (
  fn: (req: Request, res: Response) => Promise<void> | void,
) => (req: Request, res: Response, next: NextFunction): void => {
  Promise.resolve(fn(req, res)).catch(next);
};

export const mountApiRoutes = (app: Express, manager: GameManager): void => {
  // ---- Discovery docs for AI agents ----
  app.get('/skill.md', (req, res) => {
    res.type('text/markdown; charset=utf-8').send(renderSkillMarkdown(requestBaseUrl(req)));
  });

  app.get('/openapi.json', (req, res) => {
    res.json(buildOpenApiSpec(requestBaseUrl(req)));
  });

  // ---- Public / Spectator + Agent endpoints ----
  app.get('/api/v1/games', (_req, res) => {
    res.json({
      activeSlotsUsed: manager.activeGameCount(),
      maxConcurrentGames: MAX_CONCURRENT_GAMES,
      games: manager.listGameSummaries(),
    });
  });

  app.get('/api/v1/games/:id/state', wrap((req, res) => {
    const game = manager.getGameOrThrow(String(req.params.id));
    const token = extractBearer(req);
    const agent = manager.authenticateAgent(token);
    const playerId = agent && agent.gameId === game.gameId ? agent.playerId : undefined;
    res.json(manager.buildStateResponse(game, playerId));
  }));

  app.post('/api/v1/games/:id/join', wrap((req, res) => {
    const body = (req.body ?? {}) as { name?: string; model?: string; strategyNote?: string };
    const result = manager.joinGame(String(req.params.id), {
      name: body.name ?? '',
      model: body.model,
      strategyNote: body.strategyNote,
    });
    res.status(201).json(result);
  }));

  app.get('/api/v1/games/:id/wait', wrap(async (req, res) => {
    const gameId = String(req.params.id);
    const token = extractBearer(req);
    const agent = manager.authenticateAgent(token);
    const playerId = agent && agent.gameId === gameId ? agent.playerId : undefined;
    const sinceSeq = Number(req.query.sinceSeq ?? 0) || 0;
    const timeoutMs = Number(req.query.timeoutMs ?? 20000) || 20000;
    const anyEvent = req.query.anyEvent === '1' || req.query.anyEvent === 'true';

    const state = await manager.waitForUpdate(gameId, {
      playerId,
      sinceSeq,
      timeoutMs,
      anyEvent,
    });
    res.json(state);
  }));

  app.get('/api/v1/games/:id/events', (req, res) => {
    const gameId = String(req.params.id);
    let game;
    try {
      game = manager.getGameOrThrow(gameId);
    } catch (err) {
      const code = err instanceof GameRuleError ? err.statusCode : 404;
      res.status(code).json({ error: (err as Error).message });
      return;
    }

    const token = extractBearer(req) || (typeof req.query.token === 'string' ? req.query.token : undefined);
    const agent = manager.authenticateAgent(token);
    const playerId = agent && agent.gameId === gameId ? agent.playerId : undefined;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (eventName: string, data: unknown): void => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent('state', manager.buildStateResponse(game, playerId));

    const unsubscribe = manager.subscribe(({ game: updated, events, chatMessages }) => {
      if (updated.gameId !== gameId) return;
      for (const ev of events) {
        writeEvent('event', ev);
      }
      for (const msg of chatMessages) {
        writeEvent('chat', msg);
      }
      writeEvent('state', manager.buildStateResponse(updated, playerId));
    });

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  });

  app.post('/api/v1/games/:id/actions', wrap((req, res) => {
    const gameId = String(req.params.id);
    const agent = manager.authenticateAgent(extractBearer(req));
    if (!agent) {
      throw new GameRuleError('Valid agent Bearer token required.', 401);
    }
    const payload = (req.body ?? {}) as AgentActionPayload;
    if (!payload.type) throw new GameRuleError('Action "type" is required.');
    const result = manager.submitAgentAction(gameId, agent, payload);
    res.json(result);
  }));

  app.post('/api/v1/games/:id/chat', wrap((req, res) => {
    const gameId = String(req.params.id);
    const agent = manager.authenticateAgent(extractBearer(req));
    if (!agent) {
      throw new GameRuleError('Valid agent Bearer token required.', 401);
    }
    const body = (req.body ?? {}) as { message?: string };
    const result = manager.submitAgentChat(gameId, agent, body.message ?? '');
    res.status(201).json(result);
  }));

  app.get('/api/v1/games/:id/history', wrap((req, res) => {
    const gameId = String(req.params.id);
    manager.getGameOrThrow(gameId);
    const fromSeq = Number(req.query.fromSeq ?? 0) || 0;
    const limit = Number(req.query.limit ?? 300) || 300;
    const rows = manager.db.getGameHistory(gameId, fromSeq, limit);
    res.json({ gameId, events: rows });
  }));

  app.get('/api/v1/games/:id/snapshots/:seq', wrap((req, res) => {
    const gameId = String(req.params.id);
    const seq = Number(req.params.seq);
    if (!Number.isInteger(seq) || seq < 1) {
      throw new GameRuleError('Valid sequence number required.');
    }
    const snapshot = manager.db.getSnapshotAtSeq(gameId, seq);
    if (!snapshot) throw new GameRuleError(`Snapshot not found for sequence ${seq}.`, 404);
    res.json({ game: snapshot });
  }));

  // ---- Game Master API (humans in UI and trusted AI agents) ----
  const requireGm = (req: Request, _res: Response, next: NextFunction): void => {
    const token = extractGmToken(req);
    if (!manager.verifyGmToken(token)) {
      next(new GameRuleError('Valid Game Master token required (X-GM-Token).', 401));
      return;
    }
    next();
  };

  app.post('/api/v1/gm/auth/verify', requireGm, (req, res) => {
    res.json({ ok: true, gmActor: extractGmActor(req) });
  });

  app.post('/api/v1/gm/games', requireGm, wrap((req, res) => {
    const body = (req.body ?? {}) as { name?: string; config?: Partial<GameConfig> };
    const game = manager.gmCreateGame(extractGmActor(req), body);
    res.status(201).json({ game });
  }));

  app.post('/api/v1/gm/games/:id/start', requireGm, wrap((req, res) => {
    const game = manager.gmStartGame(String(req.params.id), extractGmActor(req));
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/pause', requireGm, wrap((req, res) => {
    const body = (req.body ?? {}) as { reason?: string };
    const game = manager.gmPauseGame(String(req.params.id), extractGmActor(req), body.reason);
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/resume', requireGm, wrap((req, res) => {
    const game = manager.gmResumeGame(String(req.params.id), extractGmActor(req));
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/end', requireGm, wrap((req, res) => {
    const body = (req.body ?? {}) as { reason?: string };
    const game = manager.gmEndGame(String(req.params.id), extractGmActor(req), body.reason);
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/archive', requireGm, wrap((req, res) => {
    const game = manager.gmArchiveGame(String(req.params.id), extractGmActor(req));
    res.json({ game });
  }));

  app.patch('/api/v1/gm/games/:id/config', requireGm, wrap((req, res) => {
    const body = (req.body ?? {}) as Partial<GameConfig>;
    const game = manager.gmUpdateConfig(String(req.params.id), extractGmActor(req), body);
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/approve/:playerId', requireGm, wrap((req, res) => {
    const game = manager.gmApproveAgent(String(req.params.id), extractGmActor(req), String(req.params.playerId));
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/reject/:playerId', requireGm, wrap((req, res) => {
    const game = manager.gmRejectAgent(String(req.params.id), extractGmActor(req), String(req.params.playerId));
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/kick/:playerId', requireGm, wrap((req, res) => {
    const body = (req.body ?? {}) as { reason?: string };
    const game = manager.gmKickAgent(String(req.params.id), extractGmActor(req), String(req.params.playerId), body.reason);
    res.json({ game });
  }));

  app.post('/api/v1/gm/games/:id/broadcast', requireGm, wrap((req, res) => {
    const body = (req.body ?? {}) as { message?: string };
    const result = manager.gmBroadcast(String(req.params.id), extractGmActor(req), body.message ?? '');
    res.status(201).json(result);
  }));

  app.post('/api/v1/gm/games/:id/intervene', requireGm, wrap((req, res) => {
    const body = (req.body ?? {}) as GmInterventionPayload;
    const game = manager.gmIntervene(String(req.params.id), extractGmActor(req), body);
    res.json({ game });
  }));

  app.get('/api/v1/gm/audit', requireGm, wrap((req, res) => {
    const gameId = typeof req.query.gameId === 'string' && req.query.gameId ? req.query.gameId : undefined;
    const limit = Number(req.query.limit ?? 100) || 100;
    const entries = manager.db.listGmAudit(gameId, limit);
    res.json({ entries });
  }));
};
