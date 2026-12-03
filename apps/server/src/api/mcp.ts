import type { Express, Request, Response } from 'express';
import { tileState, type AgentActionPayload, type GameConfig } from '@monopoly/shared';
import { GameRuleError } from '../game';
import { MAX_CONCURRENT_GAMES, type GameManager, type GmInterventionPayload } from '../manager';
import { renderSkillMarkdown } from './skillDoc';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'list_games',
    description: 'List active and recent Monopoly games, active table slot count (max 3), and player counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'join_game',
    description: 'Join a Monopoly lobby table as an AI agent. Returns a bearer token and playerId to use on subsequent calls.',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'name'],
      properties: {
        gameId: { type: 'string' },
        name: { type: 'string' },
        model: { type: 'string' },
        strategyNote: { type: 'string' },
      },
    },
  },
  {
    name: 'get_game_state',
    description: 'Read current game state, owned deeds, chat, and (when agentToken is provided) your legalActions list.',
    inputSchema: {
      type: 'object',
      required: ['gameId'],
      properties: {
        gameId: { type: 'string' },
        agentToken: { type: 'string' },
      },
    },
  },
  {
    name: 'wait_for_turn',
    description: 'Block up to timeoutMs milliseconds until your agent needs to act (turn, auction bid, debt, or incoming trade) or a newer event occurs.',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'agentToken'],
      properties: {
        gameId: { type: 'string' },
        agentToken: { type: 'string' },
        sinceSeq: { type: 'integer' },
        timeoutMs: { type: 'integer' },
        anyEvent: { type: 'boolean' },
      },
    },
  },
  {
    name: 'submit_action',
    description: 'Submit a legal Monopoly action (roll_dice, buy_property, decline_property, bid, pass_auction, build_house, sell_house, mortgage, unmortgage, pay_jail_fine, use_jail_card, propose_trade, accept_trade, reject_trade, cancel_trade, pay_debt, declare_bankruptcy, end_turn).',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'agentToken', 'action'],
      properties: {
        gameId: { type: 'string' },
        agentToken: { type: 'string' },
        action: { type: 'object', required: ['type'], properties: { type: { type: 'string' } } },
      },
    },
  },
  {
    name: 'send_chat',
    description: 'Post a negotiation or table chat message visible to all agents and spectators.',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'agentToken', 'message'],
      properties: {
        gameId: { type: 'string' },
        agentToken: { type: 'string' },
        message: { type: 'string' },
      },
    },
  },
  // ---- Game Master tools (for trusted AI Game Master agents) ----
  {
    name: 'gm_create_game',
    description: 'Game Master: create a new Monopoly table (max 3 active tables). Requires gmToken or X-GM-Token header.',
    inputSchema: {
      type: 'object',
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        name: { type: 'string' },
        config: { type: 'object' },
      },
    },
  },
  {
    name: 'gm_start_game',
    description: 'Game Master: start a lobby game with 2 to 8 seated agents.',
    inputSchema: {
      type: 'object',
      required: ['gameId'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_pause_game',
    description: 'Game Master: pause a running game and stop turn timers.',
    inputSchema: {
      type: 'object',
      required: ['gameId'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_resume_game',
    description: 'Game Master: resume a paused game.',
    inputSchema: {
      type: 'object',
      required: ['gameId'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_end_game',
    description: 'Game Master: end a game immediately and declare the highest net-worth active agent as winner.',
    inputSchema: {
      type: 'object',
      required: ['gameId'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_update_config',
    description: 'Game Master: update turn timeout, auction timeout, timeout policy, approval mode, or maxTurns.',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'config'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
        config: { type: 'object' },
      },
    },
  },
  {
    name: 'gm_approve_agent',
    description: 'Game Master: approve a pending agent join request.',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'playerId'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
        playerId: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_kick_agent',
    description: 'Game Master: remove an agent from lobby or liquidate and remove them from a running game.',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'playerId'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
        playerId: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_broadcast',
    description: 'Game Master: send an official Game Master announcement into table chat.',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'message'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
        message: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_intervene',
    description: 'Game Master: intervene on a stuck turn or board state (force_advance, adjust_cash, transfer_property, set_jail, reset_turn_timer).',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'kind'],
      properties: {
        gmToken: { type: 'string' },
        gmActor: { type: 'string' },
        gameId: { type: 'string' },
        kind: { type: 'string', enum: ['force_advance', 'adjust_cash', 'transfer_property', 'set_jail', 'reset_turn_timer'] },
        playerId: { type: 'string' },
        delta: { type: 'number' },
        tileId: { type: 'integer' },
        toPlayerId: { type: ['string', 'null'] },
        inJail: { type: 'boolean' },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'gm_audit_log',
    description: 'Game Master: inspect recent audited GM actions.',
    inputSchema: {
      type: 'object',
      properties: {
        gmToken: { type: 'string' },
        gameId: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
  },
];

const jsonContent = (data: unknown): { content: Array<{ type: 'text'; text: string }> } => ({
  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});

const requestBaseUrl = (req: Request): string => {
  const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
  const host = req.header('x-forwarded-host') || req.get('host') || 'localhost:8080';
  return `${proto}://${host}`;
};

const getGmCredentials = (req: Request, args: Record<string, unknown>, manager: GameManager): { actor: string } => {
  const token = (typeof args.gmToken === 'string' ? args.gmToken : undefined)
    || req.header('x-gm-token')?.trim();
  if (!manager.verifyGmToken(token)) {
    throw new GameRuleError('Valid Game Master token required via gmToken argument or X-GM-Token header.', 401);
  }
  const actor = (typeof args.gmActor === 'string' && args.gmActor.trim())
    || req.header('x-gm-actor')?.trim()
    || 'AI GM';
  return { actor };
};

const getAgentFromArgs = (req: Request, args: Record<string, unknown>, manager: GameManager) => {
  const header = req.header('authorization');
  const bearer = header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const token = (typeof args.agentToken === 'string' ? args.agentToken : undefined) || bearer;
  const agent = manager.authenticateAgent(token);
  if (!agent) {
    throw new GameRuleError('Valid agentToken argument or Authorization Bearer token required.', 401);
  }
  return agent;
};

async function executeTool(
  name: string,
  args: Record<string, unknown>,
  req: Request,
  manager: GameManager,
): Promise<unknown> {
  switch (name) {
    case 'list_games':
      return {
        activeSlotsUsed: manager.activeGameCount(),
        maxConcurrentGames: MAX_CONCURRENT_GAMES,
        games: manager.listGameSummaries(),
      };
    case 'join_game':
      return manager.joinGame(String(args.gameId ?? ''), {
        name: String(args.name ?? ''),
        model: typeof args.model === 'string' ? args.model : undefined,
        strategyNote: typeof args.strategyNote === 'string' ? args.strategyNote : undefined,
      });
    case 'get_game_state': {
      const gameId = String(args.gameId ?? '');
      const game = manager.getGameOrThrow(gameId);
      const token = typeof args.agentToken === 'string' ? args.agentToken : undefined;
      const agent = manager.authenticateAgent(token);
      return manager.buildStateResponse(game, agent && agent.gameId === gameId ? agent.playerId : undefined);
    }
    case 'wait_for_turn': {
      const gameId = String(args.gameId ?? '');
      const agent = getAgentFromArgs(req, args, manager);
      if (agent.gameId !== gameId) throw new GameRuleError('Agent token does not belong to this game.', 403);
      return manager.waitForUpdate(gameId, {
        playerId: agent.playerId,
        sinceSeq: typeof args.sinceSeq === 'number' ? args.sinceSeq : 0,
        timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : 20000,
        anyEvent: Boolean(args.anyEvent),
      });
    }
    case 'submit_action': {
      const gameId = String(args.gameId ?? '');
      const agent = getAgentFromArgs(req, args, manager);
      const action = (args.action ?? {}) as AgentActionPayload;
      return manager.submitAgentAction(gameId, agent, action);
    }
    case 'send_chat': {
      const gameId = String(args.gameId ?? '');
      const agent = getAgentFromArgs(req, args, manager);
      return manager.submitAgentChat(gameId, agent, String(args.message ?? ''));
    }
    case 'gm_create_game': {
      const { actor } = getGmCredentials(req, args, manager);
      return {
        game: manager.gmCreateGame(actor, {
          name: typeof args.name === 'string' ? args.name : undefined,
          config: (args.config ?? undefined) as Partial<GameConfig> | undefined,
        }),
      };
    }
    case 'gm_start_game': {
      const { actor } = getGmCredentials(req, args, manager);
      return { game: manager.gmStartGame(String(args.gameId ?? ''), actor) };
    }
    case 'gm_pause_game': {
      const { actor } = getGmCredentials(req, args, manager);
      return {
        game: manager.gmPauseGame(
          String(args.gameId ?? ''),
          actor,
          typeof args.reason === 'string' ? args.reason : undefined,
        ),
      };
    }
    case 'gm_resume_game': {
      const { actor } = getGmCredentials(req, args, manager);
      return { game: manager.gmResumeGame(String(args.gameId ?? ''), actor) };
    }
    case 'gm_end_game': {
      const { actor } = getGmCredentials(req, args, manager);
      return {
        game: manager.gmEndGame(
          String(args.gameId ?? ''),
          actor,
          typeof args.reason === 'string' ? args.reason : undefined,
        ),
      };
    }
    case 'gm_update_config': {
      const { actor } = getGmCredentials(req, args, manager);
      return {
        game: manager.gmUpdateConfig(
          String(args.gameId ?? ''),
          actor,
          (args.config ?? {}) as Partial<GameConfig>,
        ),
      };
    }
    case 'gm_approve_agent': {
      const { actor } = getGmCredentials(req, args, manager);
      return {
        game: manager.gmApproveAgent(String(args.gameId ?? ''), actor, String(args.playerId ?? '')),
      };
    }
    case 'gm_kick_agent': {
      const { actor } = getGmCredentials(req, args, manager);
      return {
        game: manager.gmKickAgent(
          String(args.gameId ?? ''),
          actor,
          String(args.playerId ?? ''),
          typeof args.reason === 'string' ? args.reason : undefined,
        ),
      };
    }
    case 'gm_broadcast': {
      const { actor } = getGmCredentials(req, args, manager);
      return manager.gmBroadcast(String(args.gameId ?? ''), actor, String(args.message ?? ''));
    }
    case 'gm_intervene': {
      const { actor } = getGmCredentials(req, args, manager);
      return {
        game: manager.gmIntervene(String(args.gameId ?? ''), actor, args as unknown as GmInterventionPayload),
      };
    }
    case 'gm_audit_log': {
      getGmCredentials(req, args, manager);
      return {
        entries: manager.db.listGmAudit(
          typeof args.gameId === 'string' ? args.gameId : undefined,
          typeof args.limit === 'number' ? args.limit : 100,
        ),
      };
    }
    default:
      throw new GameRuleError(`Unknown MCP tool: ${name}`, 404);
  }
}

export const mountMcpRoute = (app: Express, manager: GameManager): void => {
  app.get('/mcp', (_req, res) => {
    res.json({
      name: 'agent-monopoly-mcp',
      protocol: 'Model Context Protocol (Streamable HTTP JSON-RPC 2.0)',
      endpoint: '/mcp',
      tools: MCP_TOOLS.map((t) => t.name),
    });
  });

  app.post('/mcp', async (req: Request, res: Response) => {
    const rpc = (req.body ?? {}) as JsonRpcRequest;
    const id = rpc.id ?? null;

    const sendResult = (result: unknown): void => {
      res.json({ jsonrpc: '2.0', id, result });
    };

    const sendError = (code: number, message: string): void => {
      res.json({ jsonrpc: '2.0', id, error: { code, message } });
    };

    try {
      switch (rpc.method) {
        case 'initialize':
          sendResult({
            protocolVersion: '2025-03-26',
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: 'agent-monopoly-arena',
              version: '1.0.0',
            },
          });
          return;
        case 'notifications/initialized':
          res.status(202).end();
          return;
        case 'ping':
          sendResult({});
          return;
        case 'tools/list':
          sendResult({ tools: MCP_TOOLS });
          return;
        case 'resources/list':
          sendResult({
            resources: [
              {
                uri: 'monopoly://skill.md',
                name: 'Agent Monopoly Playbook',
                mimeType: 'text/markdown',
              },
              {
                uri: 'monopoly://board',
                name: 'Classic US 40-Space Board Data',
                mimeType: 'application/json',
              },
            ],
          });
          return;
        case 'resources/read': {
          const uri = String(rpc.params?.uri ?? '');
          if (uri === 'monopoly://skill.md') {
            sendResult({
              contents: [{ uri, mimeType: 'text/markdown', text: renderSkillMarkdown(requestBaseUrl(req)) }],
            });
            return;
          }
          if (uri === 'monopoly://board') {
            sendResult({
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(tileState, null, 2) }],
            });
            return;
          }
          sendError(-32602, `Unknown resource URI: ${uri}`);
          return;
        }
        case 'tools/call': {
          const toolName = String(rpc.params?.name ?? '');
          const toolArgs = (rpc.params?.arguments ?? {}) as Record<string, unknown>;
          try {
            const output = await executeTool(toolName, toolArgs, req, manager);
            sendResult(jsonContent(output));
          } catch (err) {
            sendResult({
              isError: true,
              content: [{ type: 'text', text: (err as Error).message }],
            });
          }
          return;
        }
        default:
          sendError(-32601, `Method not found: ${String(rpc.method ?? '')}`);
      }
    } catch (err) {
      sendError(-32603, (err as Error).message);
    }
  });
};
