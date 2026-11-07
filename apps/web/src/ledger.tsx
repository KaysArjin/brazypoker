import type { LedgerEntry, RoomView } from '@brazypoker/protocol';
import { chips } from './chips';

const entryNames: Record<LedgerEntry['type'], string> = {
  'buy-in': 'Buy-in', rebuy: 'Rebuy', 'cash-out': 'Cash-out',
};

export function Ledger({ ledger, precision, ended }: {
  ledger: Extract<RoomView, { status: 'admitted' }>['ledger']; precision: number; ended: boolean;
}) {
  const { balances, entries } = ledger;
  const pending = balances.some((balance) => balance.profitLoss === null);
  const names = new Map(balances.map(({ playerId, nickname }) => [playerId, nickname]));

  return (
    <details className="panel ledger" open={ended || undefined}>
      <summary>{ended ? 'Final session ledger' : 'Session ledger'}</summary>
      {balances.length === 0 ? <p className="muted">No buy-ins yet.</p> : (
        <>
          {pending && <p className="muted">Profit and loss updates after the hand.</p>}
          <div className="ledger-scroll" role="region" aria-label="Player balances" tabIndex={0}>
            <table>
              <thead><tr>
                <th scope="col">Player</th>
                <th scope="col">Bought in</th>
                <th scope="col">Cashed out</th>
                <th scope="col">Stack</th>
                {pending && <th scope="col">In pot</th>}
                <th scope="col">Profit / loss</th>
              </tr></thead>
              <tbody>{balances.map((balance) => (
                <tr key={balance.playerId}>
                  <th scope="row">{balance.nickname}</th>
                  <td>{chips(balance.boughtIn, precision)}</td>
                  <td>{chips(balance.cashedOut, precision)}</td>
                  <td>{chips(balance.stack, precision)}</td>
                  {pending && <td>{chips(balance.committed, precision)}</td>}
                  <td>{balance.profitLoss === null ? '—' : `${balance.profitLoss > 0 ? '+' : ''}${chips(balance.profitLoss, precision)}`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <details className="transactions">
            <summary>Transactions ({entries.length})</summary>
            <ul>{entries.toReversed().map((entry) => (
              <li key={entry.id}>
                <span>{entryNames[entry.type]} · {names.get(entry.playerId)}</span>
                <span>{chips(entry.amount, precision)}{precision === 0 && ' chips'}</span>
              </li>
            ))}</ul>
          </details>
        </>
      )}
    </details>
  );
}
