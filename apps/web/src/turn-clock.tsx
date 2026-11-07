import { useEffect, useState } from 'react';

export function TurnClock({ remainingMs, paused }: { remainingMs: number; paused: boolean }) {
  const [remaining, setRemaining] = useState(remainingMs);

  useEffect(() => {
    setRemaining(remainingMs);
    if (paused) return;
    const end = performance.now() + remainingMs;
    const interval = window.setInterval(() => setRemaining(Math.max(0, end - performance.now())), 200);
    return () => window.clearInterval(interval);
  }, [paused, remainingMs]);

  return <p role="timer" aria-label="Turn time remaining" className="turn-clock">{Math.ceil(remaining / 1000)}s left</p>;
}
