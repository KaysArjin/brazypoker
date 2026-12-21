import { useEffect, useState } from 'react';

export function TurnClock({ remainingMs, turnSeconds, paused }: { remainingMs: number; turnSeconds: number; paused: boolean }) {
  const [remaining, setRemaining] = useState(remainingMs);

  useEffect(() => {
    setRemaining(remainingMs);
    if (paused) return;
    const end = performance.now() + remainingMs;
    const interval = window.setInterval(() => setRemaining(Math.max(0, end - performance.now())), 200);
    return () => window.clearInterval(interval);
  }, [paused, remainingMs]);

  const share = turnSeconds > 0 ? Math.min(1, remaining / (turnSeconds * 1000)) : 0;
  return (
    <span role="timer" aria-label="Turn time remaining" className={`turn-clock${remaining <= 5000 ? ' low' : ''}`}>
      {Math.ceil(remaining / 1000)}s
      <span className="turn-bar" aria-hidden="true"><span style={{ transform: `scaleX(${share})` }} /></span>
    </span>
  );
}
