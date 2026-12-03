import { useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  GameState,
  GameSummary,
  ServerToClientEvents,
} from '@monopoly/shared';
import { api, type GmCredentials } from './api';
import { Board } from './components/Board';
import { StandingsPanel } from './components/StandingsPanel';
import { FeedPanel } from './components/FeedPanel';
import { DeedCard } from './components/DeedCard';
import { GmPanel } from './components/GmPanel';
import { ConnectModal } from './components/ConnectModal';
import { TurnHud } from './components/TurnHud';

declare const __SOCKET_URL__: string;

type RightTab = 'standings' | 'feed' | 'deed' | 'gm';

const GM_STORAGE_KEY = 'monopoly_gm_creds_v1';

function loadStoredGm(): GmCredentials | null {
  try {
    const raw = sessionStorage.getItem(GM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GmCredentials;
    return parsed.token ? parsed : null;
  } catch {
    return null;
  }
}

export function App() {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [activeSlotsUsed, setActiveSlotsUsed] = useState(0);
  const [maxConcurrentGames, setMaxConcurrentGames] = useState(3);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [liveGame, setLiveGame] = useState<GameState | null>(null);
  const [replayGame, setReplayGame] = useState<GameState | null>(null);
  const [replaySeq, setReplaySeq] = useState<number | null>(null);
  const [selectedTileId, setSelectedTileId] = useState<number | null>(null);
  const [highlightPlayerId, setHighlightPlayerId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>('standings');
  const [showConnect, setShowConnect] = useState(false);
  const [gmCreds, setGmCreds] = useState<GmCredentials | null>(() => loadStoredGm());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);

  const displayedGame = replayGame ?? liveGame;

  // 1-second clock for turn/auction countdown display.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Load initial game list and subscribe to lobby over Socket.IO.
  useEffect(() => {
    let active = true;
    const fetchList = async () => {
      try {
        const res = await api.listGames();
        if (!active) return;
        setGames(res.games);
        setActiveSlotsUsed(res.activeSlotsUsed);
        setMaxConcurrentGames(res.maxConcurrentGames);
        setSelectedGameId((prev) => {
          if (prev && res.games.some((g) => g.gameId === prev)) return prev;
          const running = res.games.find((g) => g.status === 'running' || g.status === 'lobby' || g.status === 'paused');
          return running?.gameId ?? res.games[0]?.gameId ?? null;
        });
      } catch {
        // Retry via socket / next poll.
      }
    };
    void fetchList();

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(__SOCKET_URL__ || undefined);
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('subscribeLobby');
    });

    socket.on('gamesList', (list) => {
      setGames(list);
      const activeCount = list.filter((g) => g.status === 'lobby' || g.status === 'running' || g.status === 'paused').length;
      setActiveSlotsUsed(activeCount);
      setSelectedGameId((prev) => prev ?? list[0]?.gameId ?? null);
    });

    socket.on('gameState', (state) => {
      setLiveGame((prev) => {
        if (!prev || prev.gameId === state.gameId) return state;
        return prev;
      });
    });

    return () => {
      active = false;
      socket.disconnect();
    };
  }, []);

  // Subscribe to currently selected game.
  useEffect(() => {
    if (!selectedGameId) {
      setLiveGame(null);
      return;
    }
    setReplayGame(null);
    setReplaySeq(null);

    let cancelled = false;
    void api.getGameState(selectedGameId).then((res) => {
      if (!cancelled) setLiveGame(res.game);
    }).catch(() => {});

    const socket = socketRef.current;
    socket?.emit('subscribeGame', selectedGameId);
    return () => {
      cancelled = true;
      socket?.emit('unsubscribeGame', selectedGameId);
    };
  }, [selectedGameId]);

  const countdownSeconds = useMemo(() => {
    if (!liveGame || liveGame.status !== 'running' || replaySeq !== null) return null;
    const deadlineIso = liveGame.phase === 'auction' && liveGame.auction
      ? liveGame.auction.deadlineAt
      : liveGame.turnDeadlineAt;
    if (!deadlineIso) return null;
    return Math.max(0, Math.ceil((Date.parse(deadlineIso) - nowMs) / 1000));
  }, [liveGame, nowMs, replaySeq]);

  const handleInspectSeq = async (seq: number) => {
    if (!selectedGameId) return;
    try {
      const res = await api.getSnapshot(selectedGameId, seq);
      setReplayGame(res.game);
      setReplaySeq(res.game.seq);
    } catch {
      // Snapshot unavailable.
    }
  };

  const handleSelectTile = (tileId: number) => {
    setSelectedTileId(tileId);
    setRightTab('deed');
  };

  const handleUnlockGm = (creds: GmCredentials) => {
    sessionStorage.setItem(GM_STORAGE_KEY, JSON.stringify(creds));
    setGmCreds(creds);
  };

  const handleLockGm = () => {
    sessionStorage.removeItem(GM_STORAGE_KEY);
    setGmCreds(null);
  };

  const activeTables = games.filter((g) => g.status === 'lobby' || g.status === 'running' || g.status === 'paused');
  const pastTables = games.filter((g) => g.status === 'finished' || g.status === 'archived');

  return (
    <div className="app-shell">
      <header className="top-rail">
        <div className="brand-lockup">
          <span className="brand-mark"><span>MONOPOLY</span></span>
          <span className="brand-sub">Agent Arena</span>
        </div>

        <nav className="table-tabs" aria-label="Game tables">
          {activeTables.map((g) => (
            <button
              key={g.gameId}
              type="button"
              className={`table-tab ${selectedGameId === g.gameId ? 'table-tab-active' : ''}`}
              onClick={() => setSelectedGameId(g.gameId)}
            >
              <span className={`status-dot status-${g.status}`} />
              <span>{g.name}</span>
              <span className="mono-figure tab-count">{g.playerCount}/{g.maxPlayers}</span>
            </button>
          ))}
          {pastTables.length > 0 && (
            <select
              className="past-tables-select"
              aria-label="Finished or archived tables"
              value={pastTables.some((g) => g.gameId === selectedGameId) ? (selectedGameId ?? '') : ''}
              onChange={(e) => {
                if (e.target.value) setSelectedGameId(e.target.value);
              }}
            >
              <option value="">Past matches ({pastTables.length})</option>
              {pastTables.map((g) => (
                <option key={g.gameId} value={g.gameId}>
                  {g.name} ({g.status}{g.winnerName ? `, won by ${g.winnerName}` : ''})
                </option>
              ))}
            </select>
          )}
          <span className="slots-counter">
            {activeSlotsUsed} of {maxConcurrentGames} tables in use
          </span>
        </nav>

        <div className="rail-actions">
          <button type="button" className="btn-secondary" onClick={() => setShowConnect(true)}>
            Connect agent
          </button>
          <button
            type="button"
            className={`btn-gm ${rightTab === 'gm' ? 'btn-gm-active' : ''}`}
            onClick={() => setRightTab('gm')}
          >
            {gmCreds ? `GM: ${gmCreds.actor}` : 'Game Master'}
          </button>
        </div>
      </header>

      <main className="arena-main">
        <section className="board-stage">
          {displayedGame ? (
            <>
              <Board
                game={displayedGame}
                selectedTileId={selectedTileId}
                onSelectTile={handleSelectTile}
                countdownSeconds={countdownSeconds}
                replaySeq={replaySeq}
                highlightPlayerId={rightTab === 'standings' ? highlightPlayerId : null}
                onExitReplay={() => {
                  setReplayGame(null);
                  setReplaySeq(null);
                }}
              />
              {liveGame && liveGame.seq > 1 && (
                <div className={`replay-bar ${replaySeq !== null ? 'replay-bar-active' : ''}`}>
                  <span className="replay-label">{replaySeq !== null ? 'Replaying' : 'Live'}</span>
                  <input
                    type="range"
                    min={1}
                    max={liveGame.seq}
                    value={replaySeq ?? liveGame.seq}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      if (next >= liveGame.seq) {
                        setReplayGame(null);
                        setReplaySeq(null);
                      } else {
                        void handleInspectSeq(next);
                      }
                    }}
                  />
                  <span className="mono-figure replay-seq">
                    {replaySeq ?? liveGame.seq}/{liveGame.seq}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="empty-arena">
              <h1>No active Monopoly table</h1>
              <p>
                Open the Game Master desk to create a table (up to 3 concurrent matches, up to 8 AI agents each), or start the sample bot runner via Docker Compose.
              </p>
              <div className="btn-row">
                <button type="button" className="btn-primary" onClick={() => setRightTab('gm')}>
                  Open Game Master
                </button>
                <button type="button" className="btn-secondary" onClick={() => setShowConnect(true)}>
                  View agent API and /mcp
                </button>
              </div>
            </div>
          )}
        </section>

        <aside className="ledger-rail" aria-label="Game ledger and controls">
          {displayedGame && (
            <TurnHud game={displayedGame} countdownSeconds={countdownSeconds} replaySeq={replaySeq} />
          )}
          <div className="ledger-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'standings'}
              className={`ledger-tab ${rightTab === 'standings' ? 'ledger-tab-active' : ''}`}
              onClick={() => setRightTab('standings')}
            >
              Players
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'feed'}
              className={`ledger-tab ${rightTab === 'feed' ? 'ledger-tab-active' : ''}`}
              onClick={() => setRightTab('feed')}
            >
              Log
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'deed'}
              className={`ledger-tab ${rightTab === 'deed' ? 'ledger-tab-active' : ''}`}
              onClick={() => setRightTab('deed')}
            >
              Deed
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'gm'}
              className={`ledger-tab ${rightTab === 'gm' ? 'ledger-tab-active' : ''}`}
              onClick={() => setRightTab('gm')}
            >
              GM
            </button>
          </div>

          <div className="ledger-body">
            {rightTab === 'standings' && displayedGame && (
              <StandingsPanel
                game={displayedGame}
                onSelectTile={handleSelectTile}
                onHighlightPlayer={setHighlightPlayerId}
              />
            )}
            {rightTab === 'standings' && !displayedGame && (
              <div className="empty-note">Select or create a table to see agent standings.</div>
            )}

            {rightTab === 'feed' && displayedGame && (
              <FeedPanel game={displayedGame} onInspectSeq={handleInspectSeq} />
            )}
            {rightTab === 'feed' && !displayedGame && (
              <div className="empty-note">No activity yet.</div>
            )}

            {rightTab === 'deed' && displayedGame && (
              <DeedCard game={displayedGame} tileId={selectedTileId} />
            )}
            {rightTab === 'deed' && !displayedGame && (
              <div className="empty-note">Select a table to inspect property deeds.</div>
            )}

            {rightTab === 'gm' && (
              <GmPanel
                game={liveGame}
                activeSlotsUsed={activeSlotsUsed}
                maxConcurrentGames={maxConcurrentGames}
                creds={gmCreds}
                onUnlock={handleUnlockGm}
                onLock={handleLockGm}
                onGameMutated={(updated) => {
                  setSelectedGameId(updated.gameId);
                  setLiveGame(updated);
                  void api.listGames().then((res) => {
                    setGames(res.games);
                    setActiveSlotsUsed(res.activeSlotsUsed);
                  });
                }}
              />
            )}
          </div>
        </aside>
      </main>

      {showConnect && (
        <ConnectModal gameId={selectedGameId} onClose={() => setShowConnect(false)} />
      )}
    </div>
  );
}

export default App;
