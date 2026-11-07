import type { LedgerEntry, RoomView } from '@brazypoker/protocol';

const entryNames: Record<LedgerEntry['type'], string> = {
  'buy-in': 'Buy-in', rebuy: 'Rebuy', 'cash-out': 'Cash-out',
};

export function Ledger({ ledger }: { ledger: Extract<RoomView, { status: 'admitted' }>['ledger'] }) {
  const { balances, entries } = ledger;
  const pending = balances.some((balance) => balance.profitLoss === null);
  const names = new Map(balances.map(({ playerId, nickname }) => [playerId, nickname]));

  return (
    <details className="panel ledger">
      <summary>Session ledger</summary>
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
                  <td>{balance.boughtIn.toLocaleString()}</td>
                  <td>{balance.cashedOut.toLocaleString()}</td>
                  <td>{balance.stack.toLocaleString()}</td>
                  {pending && <td>{balance.committed.toLocaleString()}</td>}
                  <td>{balance.profitLoss === null ? '—' : `${balance.profitLoss > 0 ? '+' : ''}${balance.profitLoss.toLocaleString()}`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <details className="transactions">
            <summary>Transactions ({entries.length})</summary>
            <ul>{entries.toReversed().map((entry) => (
              <li key={entry.id}>
                <span>{entryNames[entry.type]} · {names.get(entry.playerId)}</span>
                <span>{entry.amount.toLocaleString()} chips</span>
              </li>
            ))}</ul>
          </details>
        </>
      )}
    </details>
  );
}
