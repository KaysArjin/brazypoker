import { useEffect, useState } from 'react';
import { describeHand, type Card as CardCode } from '@brazypoker/engine';
import type { HistoryAction, HistoryHand, HistoryResult, RoomView } from '@brazypoker/protocol';
import { Card } from './card';
import { chips } from './chips';

const streets = ['preflop', 'flop', 'turn', 'river'] as const;

function actionText(action: HistoryAction, precision: number): string {
  const amount = action.amount === null ? '' : chips(action.amount, precision);
  switch (action.type) {
    case 'fold': return 'folds';
    case 'check': return 'checks';
    case 'call': return `calls ${amount}`;
    case 'bet': return `bets ${amount}`;
    case 'raise': return `raises to ${amount}`;
    case 'all-in': return `goes all in for ${amount}`;
  }
}

function HandRecord({ hand, viewerId, precision }: { hand: HistoryHand; viewerId: string; precision: number }) {
  const names = new Map(hand.players.map(({ id, nickname }) => [id, nickname]));
  const name = (id: string) => names.get(id) ?? 'Player';
  const amount = (units: number) => chips(units, precision);
  const cardsOf = (id: string) => hand.players.find((player) => player.id === id && !player.folded)?.cards ?? [];
  // Hands are named only when they were shown down on a complete board.
  const handOn = (id: string, board: CardCode[]) => {
    const cards = cardsOf(id);
    return hand.showdown && cards.length === 2 && board.length === 5 ? describeHand([...cards, ...board]) : null;
  };
  // Every winner on the board, then the hand that took the main pot.
  const boardWinners = (run: NonNullable<HistoryHand['runs']>[number]) => {
    const named = [...new Set(run.pots.flatMap(({ winners }) => winners))].map(name).join(', ');
    const main = run.pots[0]?.winners[0];
    const best = main === undefined ? null : handOn(main, run.board);
    return best ? `${named} · ${best}` : named;
  };
  const winners = Object.entries(hand.payouts).map(([id, chipsWon]) => `${name(id)} wins ${amount(chipsWon)}`);

  return (
    <details className="history-hand">
      <summary><strong>Hand {hand.number}</strong><span>{winners.join(' · ')}</span></summary>
      <div className="history-body">
        <p className="muted">
          Blinds {amount(hand.smallBlind)}/{amount(hand.bigBlind)}
          {hand.ante > 0 && ` · Ante ${amount(hand.ante)}`}
          {hand.completedAt && <>{' · '}<time dateTime={hand.completedAt}>{new Date(hand.completedAt).toLocaleString([], {
            month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
          })}</time></>}
        </p>
        <section aria-label={hand.runs ? 'Boards' : 'Board'}>
          <h3>{hand.runs ? `Run ${hand.runs.length === 2 ? 'twice' : 'three times'}` : 'Board'}</h3>
          {hand.runs ? hand.runs.map((run, index) => (
            <div key={index} className="history-run">
              <div className="cards" role="group" aria-label={`Board ${index + 1}`}>{run.board.map((card) => <Card key={card} card={card} />)}</div>
              <p className="muted">Board {index + 1} · {boardWinners(run)}</p>
            </div>
          )) : hand.board.length > 0 ? <div className="cards">{hand.board.map((card) => <Card key={card} card={card} />)}</div>
            : <p className="muted">No community cards dealt.</p>}
        </section>
        <section aria-label="Players">
          <h3>Players</h3>
          <ul className="history-players">{hand.players.map((player) => (
            <li key={player.id}>
              <div><strong>{player.nickname}{player.id === viewerId && ' (you)'}</strong>
                <p className="muted">Stack {amount(player.stack)}{player.folded && ' · Folded'}
                  {!hand.runs && handOn(player.id, hand.board) && ` · ${handOn(player.id, hand.board)}`}</p></div>
              {player.cards.length > 0 ? <div className="cards">{player.cards.map((card) => <Card key={card} card={card} />)}</div>
                : <span className="muted">Cards hidden</span>}
            </li>
          ))}</ul>
        </section>
        <section aria-label="Payouts">
          <h3>Payouts</h3>
          <ul className="history-lines">
            {hand.showdown ? hand.pots.map((pot, index) => (
              <li key={index}>{index === 0 ? 'Main pot' : `Side pot ${index}`} · {amount(pot.amount)} · {pot.winners.map(name).join(', ')}</li>
            )) : winners.map((winner) => <li key={winner}>{winner} without showdown</li>)}
            {Object.entries(hand.refunds).map(([id, refund]) => <li key={id}>{name(id)} gets {amount(refund)} back</li>)}
            {Object.entries(hand.bounty?.collected ?? {}).map(([id, total]) => <li key={`bounty-${id}`}>{name(id)} collects a 7-2 bounty of {amount(total)}</li>)}
          </ul>
        </section>
        <section aria-label="Actions">
          <h3>Actions</h3>
          {!hand.fullActionLog && <p className="muted">Actions from before hand history was enabled are unavailable.</p>}
          {hand.fullActionLog && hand.actions.length === 0 && <p className="muted">No player actions.</p>}
          {streets.map((street) => {
            const actions = hand.actions.filter((action) => action.street === street);
            if (!actions.length) return null;
            return (
              <div key={street} className="history-street">
                <h4>{street[0]!.toUpperCase() + street.slice(1)}</h4>
                <ol>{actions.map((action, index) => (
                  <li key={index}>{name(action.playerId)} {actionText(action, precision)}{action.timedOut && ' (timed out)'}</li>
                ))}</ol>
              </div>
            );
          })}
        </section>
      </div>
    </details>
  );
}

type HistoryInfo = Extract<RoomView, { status: 'admitted' }>['history'];

export function HandHistory({ history, viewerId, precision, connected, load }: {
  history: HistoryInfo;
  viewerId: string;
  precision: number;
  connected: boolean;
  load: (before: number | null) => Promise<HistoryResult>;
}) {
  const [before, setBefore] = useState<number | null>(null);
  const [page, setPage] = useState<Extract<HistoryResult, { ok: true }> | null>(null);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!connected || history.latest === null) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    void load(before).then((result) => {
      if (cancelled) return;
      if (result.ok) setPage(result);
      else setError(result.error);
    }).catch(() => {
      if (!cancelled) setError('Hand history could not be loaded.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [connected, history.latest, before, retry, load]);

  return (
    <div className="history-body">
      {history.count === 0 && <p className="muted">No completed hands yet.</p>}
      {history.earlierUnavailable && <p className="muted">Earlier hands are unavailable.</p>}
      {loading && connected && <p className="muted" role="status">Loading hands…</p>}
      {!connected && <p className="muted">History will update when the table reconnects.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {page?.hands.map((hand) => <HandRecord key={hand.id} hand={hand} viewerId={viewerId} precision={precision} />)}
      {page && page.hands.length === 0 && before !== null && <p className="muted">No older hands available.</p>}
      {(before !== null || page?.nextBefore != null || error) && <div className="button-row">
        {before !== null && <button className="secondary" disabled={!connected || loading} onClick={() => setBefore(null)}>Latest hands</button>}
        {page?.nextBefore != null && <button className="secondary" disabled={!connected || loading} onClick={() => setBefore(page.nextBefore)}>Older hands</button>}
        {error && <button className="secondary" disabled={!connected || loading} onClick={() => setRetry(retry + 1)}>Retry</button>}
      </div>}
    </div>
  );
}
