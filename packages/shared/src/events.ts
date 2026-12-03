import type { ChatMessage, GameEventRecord, GameState, GameSummary } from './types';

// Socket.IO events are spectator-only. Agents act exclusively over the HTTP REST and MCP APIs.
export interface ServerToClientEvents {
  gamesList: (games: GameSummary[]) => void;
  gameState: (state: GameState) => void;
  gameEvent: (payload: { gameId: string; event: GameEventRecord }) => void;
  chatMessage: (payload: { gameId: string; message: ChatMessage }) => void;
}

export interface ClientToServerEvents {
  subscribeLobby: () => void;
  subscribeGame: (gameId: string) => void;
  unsubscribeGame: (gameId: string) => void;
}
