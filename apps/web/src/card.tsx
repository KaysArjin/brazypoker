const suits: Record<string, { path: string; name: string }> = {
  c: { name: 'clubs', path: 'M12 2a4.6 4.6 0 0 0-3.9 7A4.7 4.7 0 1 0 10.9 16c-.2 2.3-1 4.2-2.7 6h7.6c-1.7-1.8-2.5-3.7-2.7-6a4.7 4.7 0 1 0 2.8-7A4.6 4.6 0 0 0 12 2Z' },
  d: { name: 'diamonds', path: 'M12 1.5 20 12l-8 10.5L4 12Z' },
  h: { name: 'hearts', path: 'M12 21.5C5.5 16.3 2 12.7 2 8.4A5.4 5.4 0 0 1 12 5.5a5.4 5.4 0 0 1 10 2.9c0 4.3-3.5 7.9-10 13.1Z' },
  s: { name: 'spades', path: 'M12 1.5C6 6.8 2.5 10 2.5 13.7a4.6 4.6 0 0 0 8.4 2.6c-.2 2.3-1 4-2.7 5.7h7.6c-1.7-1.7-2.5-3.4-2.7-5.7a4.6 4.6 0 0 0 8.4-2.6C21.5 10 18 6.8 12 1.5Z' },
};
const ranks: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };

export function Card({ card, hidden, reveal }: { card?: string; hidden?: boolean; reveal?: { delay: number; dealt?: boolean } | undefined }) {
  if (!card) return <span className={`card ${hidden ? 'card-back' : 'card-empty'}`} aria-hidden="true" />;
  const rank = card[0]!;
  const suitKey = card[1]!;
  const suit = suits[suitKey]!;
  const red = suitKey === 'd' || suitKey === 'h';
  return (
    <span className={`card card-face${red ? ' red' : ''}${reveal ? ' reveal' : ''}${reveal?.dealt ? ' dealt' : ''}`}
      style={reveal && { animationDelay: `${reveal.delay}ms` }} role="img" aria-label={`${ranks[rank] ?? rank} of ${suit.name}`}>
      <span aria-hidden="true">{rank === 'T' ? '10' : rank}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={suit.path} /></svg>
      {reveal && <span className="card-cover" aria-hidden="true" />}
    </span>
  );
}
