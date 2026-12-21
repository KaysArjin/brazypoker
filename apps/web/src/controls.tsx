import { useId, useState } from 'react';
import type { RoomOperation } from '@brazypoker/protocol';
import { chips } from './chips';
import type { SeatedView } from './table';

export interface RoomControlsProps {
  view: SeatedView;
  precision: number;
  disabled: boolean;
  betweenHands: boolean;
  send: (operation: RoomOperation) => void;
}

export function Invite() {
  const [notice, setNotice] = useState('');
  const id = useId();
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
      <label htmlFor={id}>Invite link</label>
      <div className="inline-form">
        <input id={id} name="invite-link" autoComplete="off" value={url} readOnly onFocus={(event) => event.currentTarget.select()} />
        <button type="button" onClick={() => void copy()}>Copy link</button>
      </div>
      <span className="muted" role="status">{notice}</span>
    </div>
  );
}

export function HostRequests({ view, precision, disabled, betweenHands, send }: RoomControlsProps) {
  return (
    <>
      {view.joinRequests.map((request) => (
        <div className="approval" key={request.id} role="group" aria-label={`Seat request from ${request.nickname}`}>
          <p><strong>{request.nickname}</strong> requested a seat.</p>
          <div className="button-row">
            <button disabled={disabled} onClick={() => send({ type: 'approve', guestId: request.id })}>Approve seat</button>
            <button disabled={disabled} className="secondary" onClick={() => send({ type: 'decline', guestId: request.id })}>Decline</button>
          </div>
        </div>
      ))}
      {view.buyInRequests.map((request) => (
        <div className="approval" key={request.id} role="group" aria-label={`Buy-in request from ${request.nickname}`}>
          <p><strong>{request.nickname}</strong> requested a buy-in of {chips(request.amount, precision)}.</p>
          <div className="button-row">
            <button disabled={disabled || !betweenHands} onClick={() => send({ type: 'approve-buy-in', playerId: request.id })}>Approve buy-in</button>
            <button disabled={disabled} className="secondary" onClick={() => send({ type: 'decline-buy-in', playerId: request.id })}>Decline</button>
          </div>
        </div>
      ))}
      {!betweenHands && view.buyInRequests.length > 0 && <p className="muted">Buy-ins can be approved after the hand.</p>}
    </>
  );
}

/** Seat actions that unblock play. Sitting out, cashing out and pausing live in the options panel. */
export function SeatPrompt({ view, precision, disabled, betweenHands, send }: RoomControlsProps) {
  const own = view.players.find((player) => player.id === view.viewerId);
  if (!own) return <button disabled={disabled || !view.canTakeSeat} onClick={() => send({ type: 'take-seat' })}>Take a seat</button>;
  if (own.status === 'sitting-out') {
    return <button className="secondary" disabled={disabled} onClick={() => send({ type: 'sit-out', sitOut: false })}>Return to play</button>;
  }
  if (own.status !== 'needs-chips' || own.buyInRequested) return null;

  const hasBoughtIn = view.ledger.balances.some((balance) => balance.playerId === view.viewerId);
  const immediate = view.isHost && betweenHands;
  const label = immediate
    ? (hasBoughtIn ? 'Rebuy' : 'Buy in')
    : (hasBoughtIn ? 'Request rebuy' : 'Request buy-in');
  return <button onClick={() => send({ type: 'request-buy-in' })} disabled={disabled}>{label} · {chips(view.settings.buyIn, precision)}</button>;
}

export function SeatOptions({ view, disabled, betweenHands, send }: RoomControlsProps) {
  const own = view.players.find((player) => player.id === view.viewerId);
  if (!own) return null;
  if (own.status === 'leaving') return <p className="muted">Your seat will be released after this hand.</p>;
  return (
    <section className="option-group" aria-labelledby="seat-options">
      <h3 id="seat-options">Your seat</h3>
      <div className="button-row">
        {own.status !== 'needs-chips' && (
          <button className="secondary" disabled={disabled} onClick={() => send({ type: 'sit-out', sitOut: own.status !== 'sitting-out' })}>
            {own.status === 'sitting-out' ? 'Return to play' : 'Sit out'}
          </button>
        )}
        <button className="secondary" disabled={disabled} onClick={() => send({ type: 'cash-out' })}>
          {own.status === 'needs-chips' ? 'Release seat' : betweenHands ? 'Cash out' : 'Cash out after hand'}
        </button>
      </div>
    </section>
  );
}

export function SessionOptions({ view, disabled, betweenHands, send }: RoomControlsProps) {
  const { paused } = view.clock;
  return (
    <section className="option-group" aria-labelledby="session-options">
      <h3 id="session-options">Session</h3>
      <div className="button-row">
        <button className="secondary" disabled={disabled} onClick={() => send({ type: paused ? 'resume' : 'pause' })}>{paused ? 'Resume table' : 'Pause table'}</button>
        <button className="secondary" disabled={disabled || !betweenHands} onClick={() => {
          if (window.confirm('End this session and cash out all stacks?')) send({ type: 'end-session' });
        }}>End session</button>
      </div>
      {!betweenHands && <p className="muted">You can end the session after this hand.</p>}
    </section>
  );
}
