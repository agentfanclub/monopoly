import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type { GameEventRecord, GameState, GmAuditEntry } from '@monopoly/shared';

export interface AgentTokenRow {
  tokenHash: string;
  gameId: string;
  playerId: string;
  agentName: string;
  model: string | null;
  status: 'pending' | 'active' | 'kicked' | 'bankrupt';
  createdAt: string;
}

export interface HistoryRow {
  seq: number;
  event: GameEventRecord;
  hasSnapshot: boolean;
}

export class MonopolyDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        seq INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        snapshot_json TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(game_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_events_game_seq ON events (game_id, seq);

      CREATE TABLE IF NOT EXISTS agent_tokens (
        token_hash TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        model TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tokens_game_player ON agent_tokens (game_id, player_id);

      CREATE TABLE IF NOT EXISTS gm_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id TEXT,
        gm_actor TEXT NOT NULL,
        action TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  saveGame(state: GameState): void {
    const stmt = this.db.prepare(`
      INSERT INTO games (id, name, status, seq, state_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        status = excluded.status,
        seq = excluded.seq,
        state_json = excluded.state_json,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      state.gameId,
      state.name,
      state.status,
      state.seq,
      JSON.stringify(state),
      state.createdAt,
      state.updatedAt,
    );
  }

  loadGames(): GameState[] {
    const rows = this.db
      .prepare('SELECT state_json FROM games ORDER BY created_at DESC')
      .all() as Array<{ state_json: string }>;
    return rows.map((row) => JSON.parse(row.state_json) as GameState);
  }

  appendEvents(gameId: string, events: GameEventRecord[], snapshotState: GameState): void {
    if (events.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO events
        (game_id, seq, type, actor_type, actor_id, actor_name, summary, payload_json, snapshot_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const snapshotJson = JSON.stringify(snapshotState);
    const lastIdx = events.length - 1;
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      // Store full snapshot on the last event of each atomic transition so replay scrubbing is exact.
      stmt.run(
        gameId,
        ev.seq,
        ev.type,
        ev.actorType,
        ev.actorId,
        ev.actorName,
        ev.summary,
        JSON.stringify(ev.payload),
        i === lastIdx ? snapshotJson : null,
        ev.createdAt,
      );
    }
  }

  getGameHistory(gameId: string, fromSeq = 0, limit = 200): HistoryRow[] {
    const rows = this.db
      .prepare(`
        SELECT seq, type, actor_type, actor_id, actor_name, summary, payload_json,
               CASE WHEN snapshot_json IS NOT NULL THEN 1 ELSE 0 END AS has_snapshot,
               created_at
        FROM events
        WHERE game_id = ? AND seq > ?
        ORDER BY seq ASC
        LIMIT ?
      `)
      .all(gameId, fromSeq, Math.min(1000, Math.max(1, limit))) as Array<{
      seq: number;
      type: string;
      actor_type: 'agent' | 'gm' | 'system';
      actor_id: string;
      actor_name: string;
      summary: string;
      payload_json: string;
      has_snapshot: number;
      created_at: string;
    }>;

    return rows.map((row) => ({
      seq: row.seq,
      hasSnapshot: row.has_snapshot === 1,
      event: {
        seq: row.seq,
        type: row.type,
        actorType: row.actor_type,
        actorId: row.actor_id,
        actorName: row.actor_name,
        summary: row.summary,
        payload: JSON.parse(row.payload_json) as Record<string, unknown>,
        createdAt: row.created_at,
      },
    }));
  }

  getSnapshotAtSeq(gameId: string, seq: number): GameState | null {
    const row = this.db
      .prepare(`
        SELECT snapshot_json FROM events
        WHERE game_id = ? AND seq <= ? AND snapshot_json IS NOT NULL
        ORDER BY seq DESC
        LIMIT 1
      `)
      .get(gameId, seq) as { snapshot_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.snapshot_json) as GameState;
  }

  upsertAgentToken(row: AgentTokenRow): void {
    this.db.prepare(`
      INSERT INTO agent_tokens (token_hash, game_id, player_id, agent_name, model, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(token_hash) DO UPDATE SET
        status = excluded.status,
        agent_name = excluded.agent_name,
        model = excluded.model
    `).run(
      row.tokenHash,
      row.gameId,
      row.playerId,
      row.agentName,
      row.model,
      row.status,
      row.createdAt,
    );
  }

  findAgentByTokenHash(tokenHash: string): AgentTokenRow | null {
    const row = this.db
      .prepare(`
        SELECT token_hash, game_id, player_id, agent_name, model, status, created_at
        FROM agent_tokens WHERE token_hash = ?
      `)
      .get(tokenHash) as {
      token_hash: string;
      game_id: string;
      player_id: string;
      agent_name: string;
      model: string | null;
      status: AgentTokenRow['status'];
      created_at: string;
    } | undefined;
    if (!row) return null;
    return {
      tokenHash: row.token_hash,
      gameId: row.game_id,
      playerId: row.player_id,
      agentName: row.agent_name,
      model: row.model,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  updateAgentStatus(gameId: string, playerId: string, status: AgentTokenRow['status']): void {
    this.db
      .prepare('UPDATE agent_tokens SET status = ? WHERE game_id = ? AND player_id = ?')
      .run(status, gameId, playerId);
  }

  recordGmAudit(
    gameId: string | null,
    gmActor: string,
    action: string,
    payload: Record<string, unknown>,
    createdAt: string,
  ): GmAuditEntry {
    const info = this.db
      .prepare(`
        INSERT INTO gm_audit (game_id, gm_actor, action, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(gameId, gmActor, action, JSON.stringify(payload), createdAt);
    return {
      id: Number(info.lastInsertRowid),
      gameId,
      gmActor,
      action,
      payload,
      createdAt,
    };
  }

  listGmAudit(gameId?: string, limit = 100): GmAuditEntry[] {
    const rows = (gameId
      ? this.db
        .prepare('SELECT id, game_id, gm_actor, action, payload_json, created_at FROM gm_audit WHERE game_id = ? ORDER BY id DESC LIMIT ?')
        .all(gameId, limit)
      : this.db
        .prepare('SELECT id, game_id, gm_actor, action, payload_json, created_at FROM gm_audit ORDER BY id DESC LIMIT ?')
        .all(limit)
    ) as Array<{
      id: number;
      game_id: string | null;
      gm_actor: string;
      action: string;
      payload_json: string;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      gameId: row.game_id,
      gmActor: row.gm_actor,
      action: row.action,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
      createdAt: row.created_at,
    }));
  }

  close(): void {
    this.db.close();
  }
}
