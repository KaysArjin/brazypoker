import { useState, type FormEvent } from 'react';
import { formatAmount, parseAmount } from '@brazypoker/engine';
import type { Player, RoomOperation, RoomView } from '@brazypoker/protocol';
import { chips } from './chips';
import { Ledger } from './ledger';
import { useRoom } from './room-connection';
import { SettingsForm } from './settings';
import { TurnClock } from './turn-clock';

type SeatedView = Extract<RoomView, { status: 'admitted' }>;
type Hand = NonNullable<SeatedView['hand']>;

function RoomForm({ roomId, declined }: { roomId?: string; declined?: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const nickname = new FormData(event.currentTarget).get('nickname');
    setError('');
    setBusy(true);
    try {
      const endpoint = roomId ? `/api/rooms/${roomId}/join` : '/api/rooms';
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname }), signal: AbortSignal.timeout(8000),
      });
      const result = await response.json() as { roomId?: string; error?: string };
      if (!response.ok || !result.roomId) {
        setError(result.error ?? 'Unable to open the room.');
        return;
      }
      if (roomId) window.location.reload();
      else window.location.assign(`/room/${result.roomId}`);
    } catch {
      setError('Unable to reach the poker server. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="entry panel" aria-labelledby="entry-title">
      <h2 id="entry-title">{roomId ? 'Join room' : 'Create a room'}</h2>
      {declined && <p role="status">The host declined your request. You can ask to join again.</p>}
      <form onSubmit={(event) => void submit(event)}>
        <label htmlFor="nickname">Nickname</label>
        <input id="nickname" name="nickname" maxLength={24} required autoComplete="nickname" />
        <button disabled={busy}>{roomId ? 'Request to join' : 'Create room'}</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}

function Invite() {
  const [notice, setNotice] = useState('');
  const url = window.location.origin + window.location.pathname;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Link copied.');
    } catch {
      setNotice('Select the link and copy it.');
    }
  }

  return (
    <div className="invite">
      <label htmlFor="invite-url">Invite link</label>
      <div className="inline-form">
        <input id="invite-url" value={url} readOnly onFocus={(event) => event.currentTarget.select()} />
        <button type="button" className="secondary" onClick={() => void copy()}>Copy link</button>
      </div>
      <span className="muted" role="status">{notice}</span>
    </div>
  );
}

const suits: Record<string, { symbol: string; name: string }> = {
  c: { symbol: '♣', name: 'clubs' }, d: { symbol: '♦', name: 'diamonds' },
  h: { symbol: '♥', name: 'hearts' }, s: { symbol: '♠', name: 'spades' },
};
const ranks: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };

function Card({ card, hidden }: { card?: string; hidden?: boolean }) {
  if (!card) return <span className={`card ${hidden ? 'card-back' : 'card-empty'}`} aria-hidden="true" />;
  const rank = card[0]!;
  const suitKey = card[1]!;
  const suit = suits[suitKey]!;
  const red = suitKey === 'd' || suitKey === 'h';
  return (
    <span className={`card card-face${red ? ' red' : ''}`} role="img" aria-label={`${ranks[rank] ?? rank} of ${suit.name}`}>
      <span aria-hidden="true">{rank === 'T' ? '10' : rank}</span>
      <span aria-hidden="true">{suit.symbol}</span>
    </span>
  );
}

const seatStatus: Record<Exclude<Player['status'], 'ready'>, string> = {
  'needs-chips': 'Needs chips', 'sitting-out': 'Sitting out',
  'waiting-for-blind': 'Waiting for big blind', leaving: 'Cashing out after hand',
};

function Seat({ player, hand, precision, own = false }: { player: Player; hand: Hand | null; precision: number; own?: boolean }) {
  const current = hand?.players.find((entry) => entry.id === player.id);
  const turn = hand?.actor === player.id;
  const status: string[] = [];
  if (current && hand?.positions.button === current.seat) status.push('Dealer');
  if (current && hand?.positions.smallBlind === current.seat) status.push('Small blind');
  if (current && hand?.positions.bigBlind === current.seat) status.push('Big blind');
  if (current?.folded) status.push('Folded');
  else if (current?.stack === 0 && hand?.street !== 'complete') status.push('All in');
  if (current && current.streetBet > 0) status.push(`${chips(current.streetBet, precision)} bet`);
  if (player.buyInRequested) status.push('Buy-in pending');
  else if (player.status !== 'ready') status.push(seatStatus[player.status]);

  return (
    <section className={`seat${turn ? ' acting' : ''}`} aria-label={own ? 'Your seat' : `Seat ${player.seat + 1}: ${player.nickname}`}>
      <div className="seat-info">
        <strong>{player.nickname}{own && <span className="muted"> (you)</span>}</strong>
        <span>{chips(player.stack, precision)}{precision === 0 && ' chips'}</span>
      </div>
      {status.length > 0 && <div className="seat-status muted">{status.join(' · ')}</div>}
      {current && (current.cards.length > 0 || (!current.folded && hand?.street !== 'complete')) && (
        <div className="cards" aria-label={current.cards.length ? 'Hole cards' : 'Hidden hole cards'}>
          {current.cards.length ? current.cards.map((card) => <Card key={card} card={card} />) : <><Card hidden /><Card hidden /></>}
        </div>
      )}
    </section>
  );
}

const streetNames: Record<Hand['street'], string> = {
  preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', complete: 'Hand complete',
};

function Board({ view, precision }: { view: SeatedView; precision: number }) {
  const { hand } = view;
  const playerName = (id: string) => view.players.find((player) => player.id === id)?.nickname
    ?? view.ledger.balances.find((balance) => balance.playerId === id)?.nickname ?? 'Player';
  const pot = hand?.pots.reduce((total, entry) => total + entry.amount, 0) ?? 0;

  return (
    <div className="board">
      <p className="muted">{hand ? `Hand ${view.handNumber} · ${streetNames[hand.street]}` : 'Waiting to deal'}</p>
      <div className="cards" aria-label="Community cards">
        {Array.from({ length: 5 }, (_, index) => {
          const card = hand?.board[index];
          return card ? <Card key={index} card={card} /> : <Card key={index} />;
        })}
      </div>
      <p className="pot">Pot {chips(pot, precision)}</p>
      <div className="outcome" aria-live="polite">
        {hand?.actor && (hand.actor === view.viewerId ? 'Your turn' : `${playerName(hand.actor)} to act`)}
        {hand?.street === 'complete' && Object.entries(hand.payouts).map(([id, amount]) => (
          <div key={id}>{playerName(id)} wins {chips(amount, precision)}</div>
        ))}
      </div>
      {view.lastTimeout && <p className="muted" role="status">
        {playerName(view.lastTimeout.playerId)} ran out of time and {view.lastTimeout.action === 'check' ? 'checked' : 'folded'}.
      </p>}
      {view.clock.remainingMs !== null && <TurnClock key={`${hand?.id}:${hand?.version}:${view.clock.deadline}`}
        remainingMs={view.clock.remainingMs} paused={view.clock.paused} />}
      {hand?.showdown && hand.pots.length > 1 && (
        <ul className="pot-results muted">
          {hand.pots.map(({ amount, winners }, index) => (
            <li key={index}>
              {index === 0 ? 'Main pot' : `Side pot ${index}`} · {chips(amount, precision)} · {winners.map(playerName).join(', ')}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Betting({ hand, precision, disabled, send }: {
  hand: Hand; precision: number; disabled: boolean; send: (operation: RoomOperation) => void;
}) {
  const { legal } = hand;
  const [amount, setAmount] = useState(legal.minRaiseTo === null ? '' : formatAmount(legal.minRaiseTo, precision));
  let to = 0;
  try { to = parseAmount(amount, precision); } catch { /* Disable the raise for incomplete amounts. */ }
  const canRaise = legal.minRaiseTo !== null && legal.maxRaiseTo !== null;
  const validRaise = canRaise && to >= legal.minRaiseTo! && to <= legal.maxRaiseTo!;
  const actionLabel = hand.currentBet === 0 ? 'Bet' : 'Raise';

  return (
    <div className="betting panel">
      <div className="action-buttons">
        <button type="button" className="secondary" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'fold' } })}>Fold</button>
        {legal.check && <button type="button" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'check' } })}>Check</button>}
        {legal.call > 0 && <button type="button" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'call' } })}>Call {chips(legal.call, precision)}</button>}
        {legal.allIn && canRaise && <button type="button" className="secondary" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'all-in' } })}>All in</button>}
      </div>
      {canRaise && (
        <form className="inline-form" onSubmit={(event) => {
          event.preventDefault();
          if (validRaise && !disabled) send({ type: 'act', handId: hand.id, action: { type: 'raise', to } });
        }}>
          <label htmlFor="raise-to">{actionLabel === 'Bet' ? 'Bet amount' : 'Raise to'}</label>
          <input id="raise-to" value={amount} inputMode={precision === 0 ? 'numeric' : 'decimal'} maxLength={16} onChange={(event) => setAmount(event.target.value)} disabled={disabled} />
          <button disabled={disabled || !validRaise}>{actionLabel}</button>
        </form>
      )}
    </div>
  );
}

interface RoomControlsProps {
  view: SeatedView;
  precision: number;
  disabled: boolean;
  betweenHands: boolean;
  send: (operation: RoomOperation) => void;
}

function HostControls({ view, precision, disabled, betweenHands, send }: RoomControlsProps) {
  return (
    <section className="panel lobby" id="host-controls" aria-label="Room access and approvals">
      <Invite />
      {view.joinRequests.map((request) => (
        <div className="approval" key={request.id} role="group" aria-label={`Seat request from ${request.nickname}`}>
          <p>{request.nickname} requested a seat.</p>
          <div className="action-buttons">
            <button disabled={disabled} onClick={() => send({ type: 'approve', guestId: request.id })}>Approve seat</button>
            <button disabled={disabled} className="secondary" onClick={() => send({ type: 'decline', guestId: request.id })}>Decline</button>
          </div>
        </div>
      ))}
      {view.buyInRequests.map((request) => (
        <div className="approval" key={request.id} role="group" aria-label={`Buy-in request from ${request.nickname}`}>
          <p>{request.nickname} requested a buy-in of {chips(request.amount, precision)}.</p>
          <div className="action-buttons">
            <button disabled={disabled || !betweenHands} onClick={() => send({ type: 'approve-buy-in', playerId: request.id })}>Approve buy-in</button>
            <button disabled={disabled} className="secondary" onClick={() => send({ type: 'decline-buy-in', playerId: request.id })}>Decline</button>
          </div>
        </div>
      ))}
      {!betweenHands && view.buyInRequests.length > 0 && <p className="muted">Buy-ins can be approved after the hand.</p>}
    </section>
  );
}

function SeatControls({ view, precision, disabled, betweenHands, send }: RoomControlsProps) {
  const own = view.players.find((player) => player.id === view.viewerId);
  if (!own) {
    return <div className="deal-controls">
      <button disabled={disabled || !view.canTakeSeat} onClick={() => send({ type: 'take-seat' })}>Take a seat</button>
      {!view.canTakeSeat && <p className="muted">Waiting for an open seat.</p>}
    </div>;
  }
  if (own.status === 'leaving') return <p className="seat-controls muted">Your seat will be released after this hand.</p>;

  const hasBoughtIn = view.ledger.balances.some((balance) => balance.playerId === view.viewerId);
  const immediate = view.isHost && betweenHands;
  const fundingLabel = immediate
    ? (hasBoughtIn ? 'Rebuy' : 'Buy in')
    : (hasBoughtIn ? 'Request rebuy' : 'Request buy-in');
  return (
    <div className="seat-controls">
      {own.status === 'needs-chips' && (own.buyInRequested ? <p className="muted">Buy-in pending.</p> : (
        <button onClick={() => send({ type: 'request-buy-in' })} disabled={disabled}>
          {fundingLabel} · {chips(view.settings.buyIn, precision)}
        </button>
      ))}
      {own.status !== 'needs-chips' && (
        <button className="secondary" disabled={disabled} onClick={() => send({ type: 'sit-out', sitOut: own.status !== 'sitting-out' })}>
          {own.status === 'sitting-out' ? 'Return to play' : 'Sit out'}
        </button>
      )}
      <button className="secondary" disabled={disabled} onClick={() => send({ type: 'cash-out' })}>
        {own.status === 'needs-chips' ? 'Release seat' : betweenHands ? 'Cash out' : 'Cash out after hand'}
      </button>
    </div>
  );
}

function PokerRoom({ roomId }: { roomId: string }) {
  const { view, connection, busy, error, send } = useRoom(roomId);
  const [wholeChips, setWholeChips] = useState(() => localStorage.getItem('brazy-chip-display') === 'whole');
  if (connection === 'missing') return <p role="status">This room is unavailable. <a href="/">Create a room</a></p>;
  if (connection === 'join' || connection === 'declined') return <RoomForm roomId={roomId} declined={connection === 'declined'} />;
  if (!view) return <p role="status">{connection === 'connecting' ? 'Connecting to room…' : 'Trying to connect…'}</p>;
  const disconnected = connection !== 'connected';
  if (view.status === 'pending') return <p role="status">{disconnected ? 'Reconnecting…' : 'Waiting for host approval.'}</p>;
  if (view.status === 'closed') return <p role="status">This session has ended. <a href="/">Create a room</a></p>;

  const { hand, settings } = view;
  const precision = wholeChips ? 0 : settings.precision;
  const disabled = busy || disconnected;
  const opponents = view.players.filter((player) => player.id !== view.viewerId);
  const own = view.players.find((player) => player.id === view.viewerId);
  const betweenHands = !hand || hand.street === 'complete';
  const controls = { view, precision, disabled, betweenHands, send: (operation: RoomOperation) => void send(operation) };
  const requests = view.joinRequests.length + view.buyInRequests.length;
  const { paused, recovered, turnSeconds } = view.clock;
  const stakes = !betweenHands && hand ? hand : settings;
  const pendingStakes = !betweenHands && hand && (
    hand.smallBlind !== settings.smallBlind || hand.bigBlind !== settings.bigBlind || hand.ante !== settings.ante
  );

  return (
    <>
      <p className="room-info muted">No-limit Hold’em · Blinds {chips(stakes.smallBlind, precision)}/{chips(stakes.bigBlind, precision)}{stakes.ante > 0 && ` · Ante ${chips(stakes.ante, precision)}`} · {view.players.length}/{view.seatLimit} seats</p>
      {pendingStakes && <p className="room-info muted">Next hand · Blinds {chips(settings.smallBlind, precision)}/{chips(settings.bigBlind, precision)} · Ante {chips(settings.ante, precision)}</p>}
      {!betweenHands && turnSeconds !== settings.turnSeconds && <p className="room-info muted">Next hand · Timer {settings.turnSeconds > 0 ? `${settings.turnSeconds}s per turn` : 'off'}</p>}
      {view.isHost && !view.ended && hand && requests > 0 && <p className="room-info"><a href="#host-controls">Review {requests} {requests === 1 ? 'request' : 'requests'}</a></p>}
      {disconnected && <p role="status" className="connection">Reconnecting to the room…</p>}
      {view.ended && <p role="status" className="connection">Session ended. <a href="/">Create a room</a></p>}
      {paused && <p role="status" className="connection">{recovered ? 'Hand recovered. Waiting for the host to resume.' : 'Table paused.'}</p>}
      {((view.isHost && !view.ended) || settings.precision > 0) && (
        <details className="panel table-settings">
          <summary>{view.isHost && !view.ended ? 'Table settings' : 'Chip display'}</summary>
          {settings.precision > 0 && <div className="display-preference">
            <label htmlFor="chip-display">Show amounts as</label>
            <select id="chip-display" value={wholeChips ? 'whole' : 'decimal'} onChange={(event) => {
              const display = event.target.value;
              setWholeChips(display === 'whole');
              localStorage.setItem('brazy-chip-display', display);
            }}>
              <option value="decimal">Decimals</option>
              <option value="whole">Whole chips</option>
            </select>
          </div>}
          {view.isHost && !view.ended && <SettingsForm key={JSON.stringify(settings)} settings={settings} locked={view.denominationLocked}
            disabled={disabled} send={controls.send} />}
        </details>
      )}
      {view.isHost && !view.ended && !hand && <HostControls {...controls} />}
      <section className="table" aria-label="Poker table">
        {opponents.length > 0 ? (
          <div className="opponents" role="region" aria-label="Other seats" tabIndex={0}>
            {opponents.map((player) => <Seat key={player.id} player={player} hand={hand} precision={precision} />)}
          </div>
        ) : <p className="empty-seat muted">Waiting for players</p>}
        <Board view={view} precision={precision} />
        {own && <Seat player={own} hand={hand} precision={precision} own />}
      </section>
      {view.isHost && !view.ended && <div className="deal-controls">
        {betweenHands && <button disabled={disabled || !view.canDeal} onClick={() => void send({ type: 'deal' })}>{hand ? 'Deal next hand' : 'Deal hand'}</button>}
        <button className="secondary" disabled={disabled} onClick={() => void send({ type: paused ? 'resume' : 'pause' })}>{paused ? 'Resume table' : 'Pause table'}</button>
        {betweenHands && <button className="secondary" disabled={disabled} onClick={() => {
          if (window.confirm('End this session and cash out all stacks?')) void send({ type: 'end-session' });
        }}>End session</button>}
        {betweenHands && !paused && !view.canDeal && <p className="muted">At least two players need chips and must be ready to play.</p>}
      </div>}
      {hand?.actor === view.viewerId && (
        <Betting key={`${hand.id}:${hand.version}:${precision}`} hand={hand} precision={precision} disabled={disabled || paused} send={controls.send} />
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {!view.ended && <SeatControls {...controls} />}
      {view.isHost && !view.ended && hand && <HostControls {...controls} />}
      <Ledger ledger={view.ledger} precision={precision} ended={view.ended} />
    </>
  );
}

export function App() {
  const roomId = window.location.pathname.match(/^\/room\/([0-9a-f]{24})\/?$/)?.[1];

  return (
    <main>
      <header className="site-header">
        <h1><a href="/">Brazy Poker</a></h1>
        {!roomId && <p className="muted">Private Texas Hold’em</p>}
      </header>
      {roomId ? <PokerRoom roomId={roomId} /> : <RoomForm />}
    </main>
  );
}
