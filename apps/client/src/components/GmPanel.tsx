import { useEffect, useState } from 'react';
import { tileState, type GameState, type GmAuditEntry, type TimeoutPolicy } from '@monopoly/shared';
import { api, type GmCredentials } from '../api';

interface GmPanelProps {
  game: GameState | null;
  activeSlotsUsed: number;
  maxConcurrentGames: number;
  creds: GmCredentials | null;
  onUnlock: (creds: GmCredentials) => void;
  onLock: () => void;
  onGameMutated: (game: GameState) => void;
}

export function GmPanel({
  game,
  activeSlotsUsed,
  maxConcurrentGames,
  creds,
  onUnlock,
  onLock,
  onGameMutated,
}: GmPanelProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [actorInput, setActorInput] = useState('Human GM');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Create table form
  const [newName, setNewName] = useState('Arena Table');
  const [maxPlayers, setMaxPlayers] = useState(8);
  const [startingCash, setStartingCash] = useState(1500);
  const [turnTimeout, setTurnTimeout] = useState(60);
  const [turnLimit, setTurnLimit] = useState(200);
  const [auctionTimeout, setAuctionTimeout] = useState(30);
  const [timeoutPolicy, setTimeoutPolicy] = useState<TimeoutPolicy>('auto_act');
  const [requireApproval, setRequireApproval] = useState(false);

  // Live config / interventions
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [cashPlayerId, setCashPlayerId] = useState('');
  const [cashDelta, setCashDelta] = useState(100);
  const [transferTileId, setTransferTileId] = useState(1);
  const [transferOwnerId, setTransferOwnerId] = useState('');
  const [jailPlayerId, setJailPlayerId] = useState('');
  const [auditEntries, setAuditEntries] = useState<GmAuditEntry[]>([]);

  useEffect(() => {
    if (!game) return;
    setTurnTimeout(game.config.turnTimeoutSeconds);
    setAuctionTimeout(game.config.auctionTimeoutSeconds);
    setTimeoutPolicy(game.config.timeoutPolicy);
    setRequireApproval(game.config.requireApproval);
    const active = game.playerOrder.filter((id) => game.players[id] && !game.players[id].bankrupt);
    if (active.length > 0) {
      if (!active.includes(cashPlayerId)) setCashPlayerId(active[0]);
      if (!active.includes(jailPlayerId)) setJailPlayerId(active[0]);
    }
  }, [game?.gameId, game?.seq]);

  const refreshAudit = async (c: GmCredentials, gameId?: string) => {
    try {
      const res = await api.gmAudit(c, gameId);
      setAuditEntries(res.entries);
    } catch {
      // Ignore transient fetch errors.
    }
  };

  useEffect(() => {
    if (creds) {
      void refreshAudit(creds, game?.gameId);
    }
  }, [creds, game?.gameId, game?.seq]);

  const runAction = async (label: string, fn: () => Promise<GameState | void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await fn();
      if (updated) onGameMutated(updated);
      setNotice(label);
      if (creds) void refreshAudit(creds, updated?.gameId ?? game?.gameId);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!creds) {
    return (
      <div className="gm-unlock">
        <h3 className="gm-section-title">Unlock Game Master desk</h3>
        <p className="gm-help">
          Enter the server GM secret to create tables, control timers, approve or kick agents, and apply audited board interventions. Trusted AI agents can use the same token over REST or /mcp.
        </p>
        <form
          className="gm-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const candidate: GmCredentials = { token: tokenInput.trim(), actor: actorInput.trim() || 'Human GM' };
              await api.verifyGm(candidate);
              onUnlock(candidate);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field-label">
            <span>GM actor name</span>
            <input
              type="text"
              value={actorInput}
              onChange={(e) => setActorInput(e.target.value)}
              placeholder="Human GM"
              required
            />
          </label>
          <label className="field-label">
            <span>GM secret token</span>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Enter GM_SECRET"
              required
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Checking token...' : 'Unlock Game Master'}
          </button>
        </form>
      </div>
    );
  }

  const activeList = game
    ? game.playerOrder.map((id) => game.players[id]).filter((p) => p && !p.bankrupt)
    : [];
  const ownableTiles = tileState.filter((t) => Boolean(t.price));

  return (
    <div className="gm-panel">
      <div className="gm-bar">
        <span>Signed in as <strong>{creds.actor}</strong></span>
        <button type="button" className="btn-ghost" onClick={onLock}>Lock</button>
      </div>

      {error && <div className="form-error">{error}</div>}
      {notice && <div className="form-notice">{notice}</div>}

      {/* Create table */}
      <section className="gm-section">
        <div className="gm-section-head">
          <h3 className="gm-section-title">Open a new table</h3>
          <span className="mono-figure">{activeSlotsUsed}/{maxConcurrentGames} slots</span>
        </div>
        <div className="gm-grid-2">
          <label className="field-label">
            <span>Table name</span>
            <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <label className="field-label">
            <span>Max agents (2-8)</span>
            <input
              type="number"
              min={2}
              max={8}
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(Number(e.target.value))}
            />
          </label>
          <label className="field-label">
            <span>Starting cash</span>
            <input
              type="number"
              min={200}
              max={10000}
              step={100}
              value={startingCash}
              onChange={(e) => setStartingCash(Number(e.target.value))}
            />
          </label>
          <label className="field-label">
            <span>Turn timeout (sec)</span>
            <input
              type="number"
              min={5}
              max={600}
              value={turnTimeout}
              onChange={(e) => setTurnTimeout(Number(e.target.value))}
            />
          </label>
        </div>
        <label className="field-label">
          <span>Turn limit (0 for none). When reached, the richest player by net worth wins.</span>
          <input
            type="number"
            min={0}
            max={10000}
            step={10}
            value={turnLimit}
            onChange={(e) => setTurnLimit(Number(e.target.value))}
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={requireApproval}
            onChange={(e) => setRequireApproval(e.target.checked)}
          />
          <span>Require GM approval before agents take a seat</span>
        </label>
        <button
          type="button"
          className="btn-primary"
          disabled={busy || activeSlotsUsed >= maxConcurrentGames}
          onClick={() => runAction('Table created.', async () => {
            const res = await api.gmCreateGame(creds, {
              name: newName,
              config: {
                maxPlayers,
                startingCash,
                turnTimeoutSeconds: turnTimeout,
                auctionTimeoutSeconds: auctionTimeout,
                timeoutPolicy,
                requireApproval,
                maxTurns: turnLimit > 0 ? turnLimit : null,
              },
            });
            return res.game;
          })}
        >
          {activeSlotsUsed >= maxConcurrentGames ? 'All 3 active table slots used' : 'Create table'}
        </button>
      </section>

      {game && (
        <>
          {/* Lifecycle controls */}
          <section className="gm-section">
            <h3 className="gm-section-title">Match controls ({game.gameId})</h3>
            <div className="btn-row">
              {game.status === 'lobby' && (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy || game.playerOrder.length < 2}
                  onClick={() => runAction('Match started.', async () => (await api.gmStartGame(creds, game.gameId)).game)}
                >
                  Start match
                </button>
              )}
              {game.status === 'running' && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => runAction('Match paused.', async () => (await api.gmPauseGame(creds, game.gameId)).game)}
                >
                  Pause timers
                </button>
              )}
              {game.status === 'paused' && (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => runAction('Match resumed.', async () => (await api.gmResumeGame(creds, game.gameId)).game)}
                >
                  Resume match
                </button>
              )}
              {(game.status === 'running' || game.status === 'paused') && (
                <button
                  type="button"
                  className="btn-danger"
                  disabled={busy}
                  onClick={() => runAction('Match ended.', async () => (await api.gmEndGame(creds, game.gameId)).game)}
                >
                  End match
                </button>
              )}
              {game.status !== 'archived' && (
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy}
                  onClick={() => runAction('Table archived.', async () => (await api.gmArchiveGame(creds, game.gameId)).game)}
                >
                  Archive table
                </button>
              )}
            </div>
          </section>

          {/* Pending approvals */}
          {game.pendingAgents.length > 0 && (
            <section className="gm-section">
              <h3 className="gm-section-title">Pending agent approvals</h3>
              {game.pendingAgents.map((req) => (
                <div key={req.playerId} className="gm-list-row">
                  <span><strong>{req.name}</strong> {req.model ? `(${req.model})` : ''}</span>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy}
                      onClick={() => runAction(`Approved ${req.name}.`, async () => (await api.gmApproveAgent(creds, game.gameId, req.playerId)).game)}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      disabled={busy}
                      onClick={() => runAction(`Rejected ${req.name}.`, async () => (await api.gmRejectAgent(creds, game.gameId, req.playerId)).game)}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* Live timer & policy settings */}
          <section className="gm-section">
            <h3 className="gm-section-title">Turn timers and timeout policy</h3>
            <div className="gm-grid-2">
              <label className="field-label">
                <span>Turn timeout (sec)</span>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={turnTimeout}
                  onChange={(e) => setTurnTimeout(Number(e.target.value))}
                />
              </label>
              <label className="field-label">
                <span>Auction bid (sec)</span>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={auctionTimeout}
                  onChange={(e) => setAuctionTimeout(Number(e.target.value))}
                />
              </label>
            </div>
            <label className="field-label">
              <span>When an agent times out</span>
              <select value={timeoutPolicy} onChange={(e) => setTimeoutPolicy(e.target.value as TimeoutPolicy)}>
                <option value="auto_act">Auto-act safe fallback</option>
                <option value="bankrupt">Bankrupt stalled agent</option>
                <option value="pause">Pause table for GM</option>
              </select>
            </label>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => runAction('Table settings saved.', async () => (
                await api.gmUpdateConfig(creds, game.gameId, {
                  turnTimeoutSeconds: turnTimeout,
                  auctionTimeoutSeconds: auctionTimeout,
                  timeoutPolicy,
                })
              ).game)}
            >
              Save timer settings
            </button>
          </section>

          {/* GM Broadcast */}
          <section className="gm-section">
            <h3 className="gm-section-title">Broadcast table announcement</h3>
            <div className="inline-form">
              <input
                type="text"
                value={broadcastMsg}
                onChange={(e) => setBroadcastMsg(e.target.value)}
                placeholder="Post an official notice in chat"
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || !broadcastMsg.trim()}
                onClick={() => runAction('Announcement posted.', async () => {
                  const res = await api.gmBroadcast(creds, game.gameId, broadcastMsg.trim());
                  setBroadcastMsg('');
                  return res.game;
                })}
              >
                Broadcast
              </button>
            </div>
          </section>

          {/* Interventions */}
          {(game.status === 'running' || game.status === 'paused') && (
            <section className="gm-section">
              <h3 className="gm-section-title">Table interventions</h3>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy || game.status !== 'running'}
                  onClick={() => runAction('Forced next step.', async () => (
                    await api.gmIntervene(creds, game.gameId, { kind: 'force_advance', reason: 'GM forced step' })
                  ).game)}
                >
                  Force next step
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy || game.status !== 'running'}
                  onClick={() => runAction('Turn timer reset.', async () => (
                    await api.gmIntervene(creds, game.gameId, { kind: 'reset_turn_timer', reason: 'GM reset clock' })
                  ).game)}
                >
                  Reset turn clock
                </button>
              </div>

              {activeList.length > 0 && (
                <>
                  <div className="gm-subform">
                    <div className="gm-subform-label">Adjust agent cash</div>
                    <div className="inline-form">
                      <select value={cashPlayerId} onChange={(e) => setCashPlayerId(e.target.value)}>
                        {activeList.map((p) => (
                          <option key={p.id} value={p.id}>{p.name} (${p.accountBalance})</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        className="input-narrow"
                        value={cashDelta}
                        onChange={(e) => setCashDelta(Number(e.target.value))}
                      />
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => runAction('Adjusted cash.', async () => (
                          await api.gmIntervene(creds, game.gameId, {
                            kind: 'adjust_cash',
                            playerId: cashPlayerId,
                            delta: cashDelta,
                            reason: 'GM cash adjustment',
                          })
                        ).game)}
                      >
                        Apply
                      </button>
                    </div>
                  </div>

                  <div className="gm-subform">
                    <div className="gm-subform-label">Transfer property deed</div>
                    <div className="inline-form">
                      <select value={transferTileId} onChange={(e) => setTransferTileId(Number(e.target.value))}>
                        {ownableTiles.map((t) => (
                          <option key={t.index} value={t.index}>#{t.index} {t.streetName}</option>
                        ))}
                      </select>
                      <select value={transferOwnerId} onChange={(e) => setTransferOwnerId(e.target.value)}>
                        <option value="">Return to Bank</option>
                        {activeList.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => runAction('Transferred deed.', async () => (
                          await api.gmIntervene(creds, game.gameId, {
                            kind: 'transfer_property',
                            tileId: transferTileId,
                            toPlayerId: transferOwnerId || null,
                            reason: 'GM deed transfer',
                          })
                        ).game)}
                      >
                        Transfer
                      </button>
                    </div>
                  </div>

                  <div className="gm-subform">
                    <div className="gm-subform-label">Jail or kick agent</div>
                    <div className="inline-form">
                      <select value={jailPlayerId} onChange={(e) => setJailPlayerId(e.target.value)}>
                        {activeList.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}{p.isJail ? ' (In Jail)' : ''}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={busy}
                        onClick={() => {
                          const target = game.players[jailPlayerId];
                          if (!target) return;
                          void runAction(target.isJail ? 'Released from Jail.' : 'Sent to Jail.', async () => (
                            await api.gmIntervene(creds, game.gameId, {
                              kind: 'set_jail',
                              playerId: jailPlayerId,
                              inJail: !target.isJail,
                              reason: 'GM jail ruling',
                            })
                          ).game);
                        }}
                      >
                        {game.players[jailPlayerId]?.isJail ? 'Release' : 'Jail'}
                      </button>
                      <button
                        type="button"
                        className="btn-danger"
                        disabled={busy}
                        onClick={() => runAction('Agent kicked.', async () => (
                          await api.gmKickAgent(creds, game.gameId, jailPlayerId, 'Removed by GM')
                        ).game)}
                      >
                        Kick
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
        </>
      )}

      {/* Audit log */}
      <section className="gm-section">
        <h3 className="gm-section-title">GM audit log</h3>
        <div className="audit-list">
          {auditEntries.length === 0 ? (
            <div className="empty-note">No GM actions recorded for this table yet.</div>
          ) : (
            auditEntries.slice(0, 20).map((entry) => (
              <div key={entry.id} className="audit-row">
                <div>
                  <strong>{entry.gmActor}</strong> {entry.action.replace(/_/g, ' ')}
                </div>
                <span className="audit-time">{new Date(entry.createdAt).toLocaleTimeString()}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
