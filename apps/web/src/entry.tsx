import { useState, type FormEvent, type ReactNode } from 'react';
import { Card } from './card';

export function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="entry">
      <div className="entry-cards" aria-hidden="true"><Card card="As" /><Card card="Kh" /></div>
      <div className="entry-content">
        <header>
          <h1><a href="/" translate="no">Brazy Poker</a></h1>
          <p className="muted">Private Texas Hold’em</p>
        </header>
        {children}
      </div>
    </main>
  );
}

export function RoomForm({ roomId, declined }: { roomId?: string; declined?: boolean }) {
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
    <section aria-labelledby="entry-title">
      <h2 id="entry-title">{roomId ? 'Join room' : 'Create a room'}</h2>
      {declined && <p role="status">The host declined your request. You can ask to join again.</p>}
      <form onSubmit={(event) => void submit(event)}>
        <label htmlFor="nickname">Nickname</label>
        <input id="nickname" name="nickname" maxLength={24} required autoComplete="nickname" spellCheck={false}
          aria-invalid={error ? true : undefined} aria-describedby={error ? 'entry-error' : undefined} />
        {error && <p id="entry-error" role="alert" className="error">{error}</p>}
        <button disabled={busy}>{roomId ? 'Request to join' : 'Create room'}</button>
      </form>
    </section>
  );
}
