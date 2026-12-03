import { useState } from 'react';
import { tileState, type GameEventRecord, type GameState } from '@monopoly/shared';

type FeedFilter = 'all' | 'chat' | 'moves';

function describeBundle(cash: number, props: number[], jailCards: number): string {
  const parts: string[] = [];
  if (cash > 0) parts.push(`$${cash}`);
  if (props.length > 0) {
    parts.push(props.map((id) => tileState[id]?.streetName ?? `#${id}`).join(', '));
  }
  if (jailCards > 0) parts.push(`${jailCards} Jail Free`);
  return parts.length > 0 ? parts.join(' + ') : 'nothing';
}

export function FeedPanel({
  game,
  onInspectSeq,
}: {
  game: GameState;
  onInspectSeq: (seq: number) => void;
}) {
  const [filter, setFilter] = useState<FeedFilter>('all');

  const matches = (ev: GameEventRecord): boolean => {
    if (filter === 'chat') {
      return ev.type === 'chat'
        || ev.type === 'gm_announcement'
        || ev.type.startsWith('trade_');
    }
    if (filter === 'moves') {
      return ev.type !== 'chat' && ev.type !== 'gm_announcement';
    }
    return true;
  };

  // Group events by turn (each turn opens with a turn_started event), newest turn first.
  const groups: { start: GameEventRecord | null; events: GameEventRecord[] }[] = [];
  for (const ev of game.recentEvents) {
    if (ev.type === 'turn_started' || groups.length === 0) {
      groups.push({ start: ev.type === 'turn_started' ? ev : null, events: [] });
      if (ev.type === 'turn_started') continue;
    }
    if (matches(ev)) groups[groups.length - 1].events.push(ev);
  }
  const visibleGroups = groups.filter((g) => g.events.length > 0).reverse();

  const openTrades = game.trades.filter((t) => t.status === 'pending');

  return (
    <div className="feed-panel">
      <div className="feed-filters">
        {(['all', 'chat', 'moves'] as FeedFilter[]).map((key) => (
          <button
            key={key}
            type="button"
            className={`filter-btn ${filter === key ? 'filter-btn-active' : ''}`}
            onClick={() => setFilter(key)}
          >
            {key === 'all' ? 'All activity' : key === 'chat' ? 'Chat and deals' : 'Moves only'}
          </button>
        ))}
      </div>

      {openTrades.length > 0 && (
        <div className="trade-ledger">
          <div className="trade-ledger-title">Pending trade offers</div>
          {openTrades.map((tr) => (
            <div key={tr.id} className="trade-ledger-item">
              <div className="trade-parties">
                <strong>{game.players[tr.fromPlayerId]?.name}</strong> offers{' '}
                <span>{describeBundle(tr.offerCash, tr.offerProperties, tr.offerJailCards)}</span>
              </div>
              <div className="trade-parties">
                to <strong>{game.players[tr.toPlayerId]?.name}</strong> for{' '}
                <span>{describeBundle(tr.requestCash, tr.requestProperties, tr.requestJailCards)}</span>
              </div>
              {tr.note && <div className="trade-note">"{tr.note}"</div>}
            </div>
          ))}
        </div>
      )}

      <div className="feed-scroll">
        {visibleGroups.length === 0 ? (
          <div className="empty-note">No events match this filter yet.</div>
        ) : (
          visibleGroups.map((group) => {
            const turnPlayerId = group.start?.payload?.playerId;
            const turnPlayer = typeof turnPlayerId === 'string' ? game.players[turnPlayerId] : undefined;
            const turnNumber = group.start?.payload?.turnNumber;
            return (
              <section key={group.start?.seq ?? `pre-${group.events[0].seq}`} className="feed-turn">
                {group.start && (
                  <h3 className="feed-turn-head">
                    <span>Turn {typeof turnNumber === 'number' ? turnNumber : ''}</span>
                    {turnPlayer && <span className="feed-turn-player">{turnPlayer.name}</span>}
                  </h3>
                )}
                {[...group.events].reverse().map((ev) => {
                  const isChat = ev.type === 'chat';
                  const isGm = ev.actorType === 'gm' || ev.type === 'gm_announcement';
                  const playerColor = game.players[ev.actorId]?.color;
                  return (
                    <div
                      key={ev.seq}
                      className={[
                        'feed-entry',
                        isChat ? 'feed-entry-chat' : '',
                        isGm ? 'feed-entry-gm' : '',
                      ].filter(Boolean).join(' ')}
                    >
                      <span
                        className="dot-color"
                        style={{ backgroundColor: playerColor ?? 'transparent', borderColor: playerColor ? undefined : 'transparent' }}
                        title={ev.actorName}
                      />
                      <div className="feed-entry-text">{ev.summary}</div>
                      <button
                        type="button"
                        className="seq-jump"
                        onClick={() => onInspectSeq(ev.seq)}
                        title={`Show the board as it was after event ${ev.seq}`}
                      >
                        {ev.seq}
                      </button>
                    </div>
                  );
                })}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
