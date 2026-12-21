import { useState } from 'react';
import { formatAmount, parseAmount } from '@brazypoker/engine';
import type { RoomOperation } from '@brazypoker/protocol';
import { chips } from './chips';
import { Icon } from './icons';
import { Clock, type Hand, type SeatedView } from './table';

export function Betting({ view, hand, precision, disabled, send }: {
  view: SeatedView; hand: Hand; precision: number; disabled: boolean; send: (operation: RoomOperation) => void;
}) {
  const { legal, currentBet } = hand;
  const own = hand.players.find((player) => player.id === view.viewerId)!;
  const min = legal.minRaiseTo ?? 0;
  const max = legal.maxRaiseTo ?? 0;
  const canRaise = legal.minRaiseTo !== null && legal.maxRaiseTo !== null;
  const [amount, setAmount] = useState(canRaise ? formatAmount(min, precision) : '');
  let to = 0;
  try { to = parseAmount(amount, precision); } catch { /* Disable the raise for incomplete amounts. */ }
  const validRaise = canRaise && to >= min && to <= max;
  const allIn = validRaise && to === max && legal.allIn;
  const opening = currentBet === 0;

  // A pot-sized raise counts the call first, then raises by the pot that call would make.
  const pot = hand.pots.reduce((total, entry) => total + entry.amount, 0);
  const potRaise = (share: number) => currentBet + Math.round((pot + legal.call) * share);
  const sizes = [
    { label: '½ pot', value: potRaise(0.5) },
    { label: 'Pot', value: potRaise(1) },
    { label: 'Max', value: max },
  ];
  const set = (value: number) => setAmount(formatAmount(Math.min(max, Math.max(min, value)), precision));
  const act = (action: Extract<RoomOperation, { type: 'act' }>['action']) => send({ type: 'act', handId: hand.id, action });

  return (
    <form className={`betting${canRaise ? '' : ' no-raise'}`} aria-label="Your action" onSubmit={(event) => {
      event.preventDefault();
      if (validRaise && !disabled) act(allIn ? { type: 'all-in' } : { type: 'raise', to });
    }}>
      <div className="bet-heading">
        <strong>Your turn</strong>
        <Clock view={view} />
        {canRaise && <label htmlFor="raise-to">{opening ? 'Bet' : 'Raise to'} <span id="raise-range">{min === max ? chips(max, precision) : `${chips(min, precision)}–${chips(max, precision)}`}</span></label>}
      </div>
      {canRaise && <div className="bet-size">
        {sizes.map(({ label, value }) => (
          <button key={label} type="button" className="secondary" aria-pressed={to === value}
            disabled={disabled || value < min || value > max} onClick={() => set(value)}>{label}</button>
        ))}
        <div className="stepper">
          <button type="button" className="secondary" aria-label="Decrease by one big blind" disabled={disabled || to <= min} onClick={() => set(to - hand.bigBlind)}><Icon name="minus" /></button>
          <input id="raise-to" name="raise-to" value={amount} autoComplete="off" inputMode={precision === 0 ? 'numeric' : 'decimal'} maxLength={16}
            aria-describedby="raise-range" aria-invalid={!validRaise} disabled={disabled}
            onFocus={(event) => event.currentTarget.select()} onChange={(event) => setAmount(event.target.value)} />
          <button type="button" className="secondary" aria-label="Increase by one big blind" disabled={disabled || to >= max} onClick={() => set(to + hand.bigBlind)}><Icon name="plus" /></button>
        </div>
      </div>}
      <div className="bet-actions">
        <button type="button" className="secondary" disabled={disabled} onClick={() => act({ type: 'fold' })}>Fold</button>
        {legal.check && <button type="button" className="call" disabled={disabled} onClick={() => act({ type: 'check' })}>Check</button>}
        {legal.call > 0 && <button type="button" className="call" disabled={disabled} onClick={() => act({ type: 'call' })}>
          {legal.call === own.stack ? 'Call all in' : 'Call'} <span>{chips(legal.call, precision)}</span>
        </button>}
        {canRaise && <button disabled={disabled || !validRaise}>
          {allIn ? 'All in' : opening ? 'Bet' : 'Raise to'} {validRaise && <span>{chips(to, precision)}</span>}
        </button>}
      </div>
    </form>
  );
}
