import { useState, type FormEvent } from 'react';
import type { RoomOperation, RoomView } from '@brazypoker/protocol';
import { useRoom } from './room-connection';

type SeatedView = Extract<RoomView, { status: 'seated' }>;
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
  const url = window.location.href;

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

function Seat({ player, hand, own }: { player: SeatedView['players'][number]; hand: Hand | null; own: boolean }) {
  const current = hand?.players.find((entry) => entry.id === player.id);
  const turn = hand?.actor === player.id;
  const status: string[] = [];
  if (hand?.positions.button === player.seat) status.push('Dealer');
  if (hand?.positions.smallBlind === player.seat) status.push('Small blind');
  if (hand?.positions.bigBlind === player.seat) status.push('Big blind');
  if (current?.folded) status.push('Folded');
  else if (current?.stack === 0 && hand?.street !== 'complete') status.push('All in');
  if (current && current.streetBet > 0) status.push(`${current.streetBet} bet`);

  return (
    <section className={`seat${turn ? ' acting' : ''}`} aria-label={own ? 'Your seat' : 'Opponent seat'}>
      <div className="seat-info">
        <strong>{player.nickname}{own && <span className="muted"> (you)</span>}</strong>
        <span>{player.stack.toLocaleString()} chips</span>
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

function Board({ view }: { view: SeatedView }) {
  const { hand } = view;
  const playerName = (id: string) => view.players.find((player) => player.id === id)?.nickname ?? 'Player';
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
      <p className="pot">Pot {pot.toLocaleString()}</p>
      <div className="outcome" aria-live="polite">
        {hand?.actor && (hand.actor === view.viewerId ? 'Your turn' : `${playerName(hand.actor)} to act`)}
        {hand?.street === 'complete' && Object.entries(hand.payouts).map(([id, amount]) => (
          <div key={id}>{playerName(id)} wins {amount.toLocaleString()}</div>
        ))}
      </div>
    </div>
  );
}

function Betting({ hand, disabled, send }: { hand: Hand; disabled: boolean; send: (operation: RoomOperation) => void }) {
  const { legal } = hand;
  const [amount, setAmount] = useState(String(legal.minRaiseTo ?? ''));
  const to = Number(amount);
  const canRaise = legal.minRaiseTo !== null && legal.maxRaiseTo !== null;
  const validRaise = canRaise && /^\d+$/.test(amount) && Number.isSafeInteger(to)
    && to >= legal.minRaiseTo! && to <= legal.maxRaiseTo!;
  const actionLabel = hand.currentBet === 0 ? 'Bet' : 'Raise';

  return (
    <div className="betting panel">
      <div className="action-buttons">
        <button type="button" className="secondary" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'fold' } })}>Fold</button>
        {legal.check && <button type="button" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'check' } })}>Check</button>}
        {legal.call > 0 && <button type="button" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'call' } })}>Call {legal.call}</button>}
        {legal.allIn && canRaise && <button type="button" className="secondary" disabled={disabled} onClick={() => send({ type: 'act', handId: hand.id, action: { type: 'all-in' } })}>All in</button>}
      </div>
      {canRaise && (
        <form className="inline-form" onSubmit={(event) => {
          event.preventDefault();
          if (validRaise && !disabled) send({ type: 'act', handId: hand.id, action: { type: 'raise', to } });
        }}>
          <label htmlFor="raise-to">{actionLabel === 'Bet' ? 'Bet amount' : 'Raise to'}</label>
          <input id="raise-to" value={amount} inputMode="numeric" onChange={(event) => setAmount(event.target.value)} disabled={disabled} />
          <button disabled={disabled || !validRaise}>{actionLabel}</button>
        </form>
      )}
    </div>
  );
}

function PokerRoom({ roomId }: { roomId: string }) {
  const { view, connection, busy, error, send } = useRoom(roomId);
  if (connection === 'missing') return <p role="status">This room is unavailable. <a href="/">Create a room</a></p>;
  if (connection === 'join' || connection === 'declined') return <RoomForm roomId={roomId} declined={connection === 'declined'} />;
  if (!view) return <p role="status">{connection === 'connecting' ? 'Connecting to room…' : 'Trying to connect…'}</p>;
  const disconnected = connection !== 'connected';
  if (view.status === 'pending') return <p role="status">{disconnected ? 'Reconnecting…' : 'Waiting for host approval.'}</p>;

  const { hand, request } = view;
  const disabled = busy || disconnected;
  const opponent = view.players.find((player) => player.id !== view.viewerId);
  const own = view.players.find((player) => player.id === view.viewerId)!;
  const betweenHands = !hand || hand.street === 'complete';
  const canDeal = view.isHost && opponent && betweenHands;
  const busted = view.players.some((player) => player.stack === 0);

  return (
    <>
      <p className="room-info muted">No-limit Hold’em · Blinds {view.smallBlind}/{view.bigBlind} · {view.startingStack.toLocaleString()} starting chips</p>
      {disconnected && <p role="status" className="connection">Reconnecting to the room…</p>}
      {view.isHost && !opponent && (
        <section className="panel lobby" aria-label="Room access">
          <Invite />
          {request ? (
            <div className="approval">
              <p>{request.nickname} requested a seat.</p>
              <div className="action-buttons">
                <button disabled={disabled} onClick={() => void send({ type: 'approve', guestId: request.id })}>Approve</button>
                <button disabled={disabled} className="secondary" onClick={() => void send({ type: 'decline', guestId: request.id })}>Decline</button>
              </div>
            </div>
          ) : <p className="muted">Waiting for a guest.</p>}
        </section>
      )}
      <section className="table" aria-label="Poker table">
        {opponent ? <Seat player={opponent} hand={hand} own={false} /> : <p className="empty-seat muted">Open seat</p>}
        <Board view={view} />
        <Seat player={own} hand={hand} own />
      </section>
      {canDeal && <div className="deal-controls">
        <button disabled={disabled || busted} onClick={() => void send({ type: 'deal' })}>{hand ? 'Deal next hand' : 'Deal hand'}</button>
      </div>}
      {betweenHands && busted && <p className="muted bust">A player is out of chips. <a href="/">Create a room</a> to play with fresh stacks.</p>}
      {!view.isHost && betweenHands && !busted && <p className="muted">Waiting for the host to deal.</p>}
      {hand?.actor === view.viewerId && (
        <Betting key={`${hand.id}:${hand.version}`} hand={hand} disabled={disabled} send={(operation) => void send(operation)} />
      )}
      {error && <p className="error" role="alert">{error}</p>}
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
