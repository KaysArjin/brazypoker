import { useState, type FormEvent } from 'react';
import { formatAmount, parseAmount } from '@brazypoker/engine';
import type { RoomOperation, TableSettings } from '@brazypoker/protocol';

const amounts = [
  ['smallBlind', 'Small blind'], ['bigBlind', 'Big blind'], ['ante', 'Ante per player'], ['buyIn', 'Default buy-in'],
] as const;

function amountFields(settings: TableSettings) {
  const { smallBlind, bigBlind, ante, buyIn, precision, sevenDeuceBounty } = settings;
  return {
    smallBlind: formatAmount(smallBlind, precision), bigBlind: formatAmount(bigBlind, precision),
    ante: formatAmount(ante, precision), buyIn: formatAmount(buyIn, precision),
    // Blank follows the default of two big blinds.
    bounty: sevenDeuceBounty > 0 ? formatAmount(sevenDeuceBounty, precision) : null as string | null,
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
  const [autoDeal, setAutoDeal] = useState(settings.autoDeal);
  const [bountyEnabled, setBountyEnabled] = useState(settings.sevenDeuceBounty > 0);
  const [maxRuns, setMaxRuns] = useState(settings.maxRuns);
  const [error, setError] = useState('');

  let defaultBounty = '';
  try { defaultBounty = formatAmount(parseAmount(draft.bigBlind, precision) * 2, precision); } catch { /* Wait for a complete big blind. */ }
  const bounty = draft.bounty ?? defaultBounty;

  function changePrecision(next: TableSettings['precision']) {
    const converted = { ...draft };
    for (const field of [...amounts.map(([name]) => name), 'bounty'] as const) {
      const value = draft[field];
      if (value === null) continue;
      try {
        converted[field] = formatAmount(parseAmount(value, precision), next);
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
          autoDeal, maxRuns, sevenDeuceBounty: bountyEnabled ? parseAmount(bounty, precision) : 0,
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
        <input type="checkbox" name="auto-deal" checked={autoDeal} disabled={disabled} onChange={(event) => setAutoDeal(event.target.checked)} />
        Deal the next hand automatically
      </label>
      <label className="check-label">
        <input type="checkbox" name="turn-timer" checked={timerEnabled} disabled={disabled} onChange={(event) => setTimerEnabled(event.target.checked)} />
        Turn timer
      </label>
      {timerEnabled && <div className="turn-seconds">
        <label htmlFor="turn-seconds">Seconds per turn</label>
        <input id="turn-seconds" name="turn-seconds" type="number" inputMode="numeric" autoComplete="off" min={5} max={180} step={1} value={turnSeconds} required
          disabled={disabled} onChange={(event) => setTurnSeconds(event.target.value)} />
      </div>}
      <label className="check-label">
        <input type="checkbox" name="seven-deuce" checked={bountyEnabled} disabled={disabled} onChange={(event) => setBountyEnabled(event.target.checked)} />
        7-2 bounty
      </label>
      {bountyEnabled && <>
        <div className="turn-seconds">
          <label htmlFor="bounty-amount">Each player pays</label>
          <input id="bounty-amount" name="bounty-amount" autoComplete="off" inputMode={precision === 0 ? 'numeric' : 'decimal'} value={bounty} required
            disabled={disabled} maxLength={14} aria-describedby="bounty-rule" onChange={(event) => setDraft({ ...draft, bounty: event.target.value })} />
        </div>
        <p id="bounty-rule" className="muted">Win with a seven and a two, and everyone else dealt in pays you. If everyone folds, show your cards to collect.</p>
      </>}
      <label className="check-label">
        <input type="checkbox" name="run-it" checked={maxRuns > 1} disabled={disabled} onChange={(event) => setMaxRuns(event.target.checked ? 2 : 1)} />
        Run it twice
      </label>
      {maxRuns > 1 && <>
        <div className="turn-seconds">
          <label htmlFor="max-runs">Players can choose</label>
          <select id="max-runs" name="max-runs" value={maxRuns} disabled={disabled} aria-describedby="run-rule"
            onChange={(event) => setMaxRuns(event.target.value === '3' ? 3 : 2)}>
            <option value={2}>Up to twice</option>
            <option value={3}>Up to three times</option>
          </select>
        </div>
        <p id="run-rule" className="muted">When everyone is all in before the river, the players in the hand choose how many boards to deal. The lowest choice is used, and each board wins an equal share of the pot.</p>
      </>}
      <p className="muted">Blinds, antes, the turn timer, and any custom rules apply on the next deal. Players can request a different buy-in, up to 10 times the default. Pending buy-ins keep their requested amount.</p>
      <button disabled={disabled}>Save settings</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
