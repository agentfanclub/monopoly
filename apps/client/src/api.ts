import type {
  GameConfig,
  GameEventRecord,
  GameState,
  GameStateResponse,
  GameSummary,
  GmAuditEntry,
} from '@monopoly/shared';

export interface GamesListResponse {
  activeSlotsUsed: number;
  maxConcurrentGames: number;
  games: GameSummary[];
}

export interface HistoryResponse {
  gameId: string;
  events: Array<{ seq: number; event: GameEventRecord; hasSnapshot: boolean }>;
}

export interface GmCredentials {
  token: string;
  actor: string;
}

const gmHeaders = (creds: GmCredentials): Record<string, string> => ({
  'Content-Type': 'application/json',
  'X-GM-Token': creds.token,
  'X-GM-Actor': creds.actor || 'Human GM',
});

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof (data as { error?: string }).error === 'string'
      ? (data as { error: string }).error
      : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  listGames: (): Promise<GamesListResponse> => fetch('/api/v1/games').then(handleJson<GamesListResponse>),

  getGameState: (gameId: string): Promise<GameStateResponse> => (
    fetch(`/api/v1/games/${encodeURIComponent(gameId)}/state`).then(handleJson<GameStateResponse>)
  ),

  getHistory: (gameId: string, fromSeq = 0, limit = 500): Promise<HistoryResponse> => (
    fetch(`/api/v1/games/${encodeURIComponent(gameId)}/history?fromSeq=${fromSeq}&limit=${limit}`)
      .then(handleJson<HistoryResponse>)
  ),

  getSnapshot: (gameId: string, seq: number): Promise<{ game: GameState }> => (
    fetch(`/api/v1/games/${encodeURIComponent(gameId)}/snapshots/${seq}`)
      .then(handleJson<{ game: GameState }>)
  ),

  verifyGm: (creds: GmCredentials): Promise<{ ok: boolean; gmActor: string }> => (
    fetch('/api/v1/gm/auth/verify', {
      method: 'POST',
      headers: gmHeaders(creds),
    }).then(handleJson<{ ok: boolean; gmActor: string }>)
  ),

  gmCreateGame: (
    creds: GmCredentials,
    body: { name: string; config: Partial<GameConfig> },
  ): Promise<{ game: GameState }> => (
    fetch('/api/v1/gm/games', {
      method: 'POST',
      headers: gmHeaders(creds),
      body: JSON.stringify(body),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmStartGame: (creds: GmCredentials, gameId: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/start`, {
      method: 'POST',
      headers: gmHeaders(creds),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmPauseGame: (creds: GmCredentials, gameId: string, reason?: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/pause`, {
      method: 'POST',
      headers: gmHeaders(creds),
      body: JSON.stringify({ reason }),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmResumeGame: (creds: GmCredentials, gameId: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/resume`, {
      method: 'POST',
      headers: gmHeaders(creds),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmEndGame: (creds: GmCredentials, gameId: string, reason?: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/end`, {
      method: 'POST',
      headers: gmHeaders(creds),
      body: JSON.stringify({ reason }),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmArchiveGame: (creds: GmCredentials, gameId: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/archive`, {
      method: 'POST',
      headers: gmHeaders(creds),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmUpdateConfig: (creds: GmCredentials, gameId: string, patch: Partial<GameConfig>): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/config`, {
      method: 'PATCH',
      headers: gmHeaders(creds),
      body: JSON.stringify(patch),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmApproveAgent: (creds: GmCredentials, gameId: string, playerId: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/approve/${encodeURIComponent(playerId)}`, {
      method: 'POST',
      headers: gmHeaders(creds),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmRejectAgent: (creds: GmCredentials, gameId: string, playerId: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/reject/${encodeURIComponent(playerId)}`, {
      method: 'POST',
      headers: gmHeaders(creds),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmKickAgent: (creds: GmCredentials, gameId: string, playerId: string, reason?: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/kick/${encodeURIComponent(playerId)}`, {
      method: 'POST',
      headers: gmHeaders(creds),
      body: JSON.stringify({ reason }),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmBroadcast: (creds: GmCredentials, gameId: string, message: string): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/broadcast`, {
      method: 'POST',
      headers: gmHeaders(creds),
      body: JSON.stringify({ message }),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmIntervene: (
    creds: GmCredentials,
    gameId: string,
    payload: {
      kind: 'force_advance' | 'adjust_cash' | 'transfer_property' | 'set_jail' | 'reset_turn_timer';
      playerId?: string;
      delta?: number;
      tileId?: number;
      toPlayerId?: string | null;
      inJail?: boolean;
      reason?: string;
    },
  ): Promise<{ game: GameState }> => (
    fetch(`/api/v1/gm/games/${encodeURIComponent(gameId)}/intervene`, {
      method: 'POST',
      headers: gmHeaders(creds),
      body: JSON.stringify(payload),
    }).then(handleJson<{ game: GameState }>)
  ),

  gmAudit: (creds: GmCredentials, gameId?: string): Promise<{ entries: GmAuditEntry[] }> => {
    const query = gameId ? `?gameId=${encodeURIComponent(gameId)}&limit=80` : '?limit=80';
    return fetch(`/api/v1/gm/audit${query}`, { headers: gmHeaders(creds) })
      .then(handleJson<{ entries: GmAuditEntry[] }>);
  },
};
