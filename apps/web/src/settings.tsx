import { useState, type FormEvent } from 'react';
import { formatAmount, parseAmount } from '@brazypoker/engine';
import type { RoomOperation, TableSettings } from '@brazypoker/protocol';

const amounts = [
  ['smallBlind', 'Small blind'], ['bigBlind', 'Big blind'], ['ante', 'Ante per player'], ['buyIn', 'Default buy-in'],
] as const;

function amountFields(settings: TableSettings) {
  const { smallBlind, bigBlind, ante, buyIn, precision } = settings;
  return {
    smallBlind: formatAmount(smallBlind, precision), bigBlind: formatAmount(bigBlind, precision),
    ante: formatAmount(ante, precision), buyIn: formatAmount(buyIn, precision),
  };
}

export function SettingsForm({ settings, locked, disabled, send }: {
  settings: TableSettings;
  locked: boolean;
  disabled: boolean;
  send: (operation: RoomOperation) => void;
}) {
  const [precision, setPrecision] = useState(settings.precision);
  const [draft, setDraft] = useState(() => amountFields(settings));
  const [timerEnabled, setTimerEnabled] = useState(settings.turnSeconds > 0);
  const [turnSeconds, setTurnSeconds] = useState(String(settings.turnSeconds || 30));
  const [error, setError] = useState('');

  function changePrecision(next: TableSettings['precision']) {
    const converted = { ...draft };
    for (const [field] of amounts) {
      try {
        converted[field] = formatAmount(parseAmount(draft[field], precision), next);
      } catch {
        // Leave incomplete input available for editing.
      }
    }
    setDraft(converted);
    setPrecision(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setError('');
    try {
      send({
        type: 'update-settings', settings: {
          precision, smallBlind: parseAmount(draft.smallBlind, precision), bigBlind: parseAmount(draft.bigBlind, precision),
          ante: parseAmount(draft.ante, precision), buyIn: parseAmount(draft.buyIn, precision),
          turnSeconds: timerEnabled ? Number(turnSeconds) : 0,
        },
      });
    } catch {
      setError(precision === 0 ? 'Enter amounts as whole chips.' : 'Enter amounts with up to two decimal places, such as 0.50.');
    }
  }

  return (
    <form className="settings-form" onSubmit={submit}>
      <label htmlFor="denomination">Session denomination</label>
      <select id="denomination" name="denomination" value={precision} disabled={disabled || locked} onChange={(event) => changePrecision(event.target.value === '2' ? 2 : 0)}>
        <option value={0}>Whole chips</option>
        <option value={2}>Decimal (100 chips = 1.00)</option>
      </select>
      {locked && <p className="muted">Denomination locks when a buy-in is requested.</p>}
      <div className="settings-fields">
        {amounts.map(([field, label]) => (
          <div key={field}>
            <label htmlFor={`settings-${field}`}>{label}</label>
            <input id={`settings-${field}`} name={field} autoComplete="off" value={draft[field]} inputMode={precision === 0 ? 'numeric' : 'decimal'} required
              disabled={disabled} maxLength={14} onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} />
          </div>
        ))}
      </div>
      <label className="check-label">
        <input type="checkbox" name="turn-timer" checked={timerEnabled} disabled={disabled} onChange={(event) => setTimerEnabled(event.target.checked)} />
        Turn timer
      </label>
      {timerEnabled && <div className="turn-seconds">
        <label htmlFor="turn-seconds">Seconds per turn</label>
        <input id="turn-seconds" name="turn-seconds" type="number" inputMode="numeric" autoComplete="off" min={5} max={180} step={1} value={turnSeconds} required
          disabled={disabled} onChange={(event) => setTurnSeconds(event.target.value)} />
      </div>}
      <p className="muted">Blinds, antes, and the turn timer apply on the next deal. Players can request a different buy-in, up to 10 times the default. Pending buy-ins keep their requested amount.</p>
      <button disabled={disabled}>Save settings</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
