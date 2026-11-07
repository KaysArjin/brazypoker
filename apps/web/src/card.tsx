const suits: Record<string, { symbol: string; name: string }> = {
  c: { symbol: '♣', name: 'clubs' }, d: { symbol: '♦', name: 'diamonds' },
  h: { symbol: '♥', name: 'hearts' }, s: { symbol: '♠', name: 'spades' },
};
const ranks: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };

export function Card({ card, hidden }: { card?: string; hidden?: boolean }) {
  if (!card) return <span className={`card ${hidden ? 'card-back' : 'card-empty'}`} aria-hidden="true" />;
  const rank = card[0]!;
  const suitKey = card[1]!;
  const suit = suits[suitKey]!;
  const red = suitKey === 'd' || suitKey === 'h';
  return (
    <span className={`card card-face${red ? ' red' : ''}`} role="img" aria-label={`${ranks[rank] ?? rank} of ${suit.name}`}>
      <span aria-hidden="true">{rank === 'T' ? '10' : rank}</span>
      <span aria-hidden="true">{suit.symbol}</span>
    </span>
  );
}
