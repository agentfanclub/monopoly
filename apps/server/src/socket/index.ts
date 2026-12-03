import type { GameManager } from '../manager';
import type { AppServer } from './types';

// Read-only spectator WebSocket gateway. Agents never play through Socket.IO.
export const registerSpectatorSocket = (io: AppServer, manager: GameManager): void => {
  manager.subscribe(({ game, events, chatMessages }) => {
    io.to('lobby').emit('gamesList', manager.listGameSummaries());
    io.to(`game:${game.gameId}`).emit('gameState', game);
    for (const ev of events) {
      io.to(`game:${game.gameId}`).emit('gameEvent', { gameId: game.gameId, event: ev });
    }
    for (const msg of chatMessages) {
      io.to(`game:${game.gameId}`).emit('chatMessage', { gameId: game.gameId, message: msg });
    }
  });

  io.on('connection', (socket) => {
    socket.on('subscribeLobby', () => {
      void socket.join('lobby');
      socket.emit('gamesList', manager.listGameSummaries());
    });

    socket.on('subscribeGame', (gameId) => {
      if (typeof gameId !== 'string') return;
      void socket.join(`game:${gameId}`);
      try {
        const game = manager.getGameOrThrow(gameId);
        socket.emit('gameState', game);
      } catch {
        // Ignore unknown game subscription.
      }
    });

    socket.on('unsubscribeGame', (gameId) => {
      if (typeof gameId !== 'string') return;
      void socket.leave(`game:${gameId}`);
    });
  });
};
