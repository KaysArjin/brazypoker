import { useState, type ReactNode } from 'react';
import { clockwise, shortHand, withHand } from '@brazypoker/engine';
import type { Player, RoomView } from '@brazypoker/protocol';
import { Card } from './card';
import { chips } from './chips';
import { extraBoards, type Reveal } from './reveal';
import { TurnClock } from './turn-clock';

export type SeatedView = Extract<RoomView, { status: 'admitted' }>;
export type Hand = NonNullable<SeatedView['hand']>;

// Clockwise from the viewer's left. A spectator can see nine seats, so the first takes the open place at the bottom.
const slots: Record<number, string[]> = {
  1: ['top'],
  2: ['top-left', 'top-right'],
  3: ['left-2', 'top', 'right-2'],
  4: ['left-2', 'top-left', 'top-right', 'right-2'],
  5: ['left-3', 'left-2', 'top', 'right-2', 'right-3'],
  6: ['left-3', 'left-2', 'top-left', 'top-right', 'right-2', 'right-3'],
  7: ['left-4', 'left-3', 'left-2', 'top', 'right-2', 'right-3', 'right-4'],
  8: ['left-4', 'left-3', 'left-2', 'top-left', 'top-right', 'right-2', 'right-3', 'right-4'],
  9: ['bottom', 'left-4', 'left-3', 'left-2', 'top-left', 'top-right', 'right-2', 'right-3', 'right-4'],
};

const seatStatus: Record<Exclude<Player['status'], 'ready'>, string> = {
  'needs-chips': 'Needs chips', 'sitting-out': 'Sitting out',
  'waiting-for-blind': 'Waiting for big blind', leaving: 'Cashing out',
};

export function playerName(view: SeatedView, id: string): string {
  return view.players.find((player) => player.id === id)?.nickname
    ?? view.ledger.balances.find((balance) => balance.playerId === id)?.nickname ?? 'Player';
}

export function Clock({ view }: { view: SeatedView }) {
  const { hand, clock } = view;
  if (clock.remainingMs === null) return null;
  return <TurnClock key={`${hand?.id}:${hand?.version}:${clock.deadline}`}
    remainingMs={clock.remainingMs} turnSeconds={clock.turnSeconds} paused={clock.paused} />;
}

/** Your best hand so far, kept as it was until newly dealt cards have turned over. */
function useOwnHand(hand: Hand | null, cards: Hand['players'][number]['cards'] | undefined, reveal: Reveal): string | null {
  const live = hand && cards?.length === 2 && (hand.runout?.runs.length ?? 0) < 2
    ? shortHand([...cards, ...hand.board]) : null;
  const [kept, setKept] = useState(live);
  if (!reveal.revealing && kept !== live) setKept(live);
  return reveal.revealing ? kept : live;
}

function Seat({ player, view, precision, slot, reveal }: { player: Player; view: SeatedView; precision: number; slot: string; reveal: Reveal }) {
  const { hand } = view;
  const own = player.id === view.viewerId;
  const current = hand?.players.find((entry) => entry.id === player.id);
  const complete = hand?.street === 'complete';
  const acting = hand?.actor === player.id;
  const bounty = view.bounty.result;
  const collected = bounty?.collected[player.id] ?? 0;
  const payout = (hand?.payouts[player.id] ?? 0) + collected;
  const won = reveal.hidingResult ? 0 : payout;
  const chipsShown = reveal.hidingResult ? Math.max(0, player.stack - payout + (bounty?.paid[player.id] ?? 0)) : player.stack;

  const marks: [string, string][] = [];
  if (current && hand?.positions.button === current.seat) marks.push(['D', 'Dealer']);
  if (current && hand?.positions.smallBlind === current.seat) marks.push(['SB', 'Small blind']);
  if (current && hand?.positions.bigBlind === current.seat) marks.push(['BB', 'Big blind']);

  let status = '';
  if (reveal.hidingResult && current && !current.folded && chipsShown === 0) status = 'All in';
  else if (player.buyInRequested) status = 'Buy-in pending';
  else if (player.status !== 'ready') status = seatStatus[player.status];
  else if (current?.stack === 0 && !current.folded && !complete) status = 'All in';
  else if (current?.folded && own) status = 'Folded';

  const stack = chips(chipsShown, precision);
  const winnings = chips(won, precision);
  const showCards = current && (current.cards.length > 0 || (!current.folded && !complete));
  const turnOver = own ? reveal.ownCards : reveal.showdown;
  const ownHand = useOwnHand(hand, own && !current?.folded ? current?.cards : undefined, reveal);
  const classes = ['seat', slot, own && 'own', acting && 'acting', current?.folded && 'folded', won > 0 && 'winner'];

  return (
    <section className={classes.filter(Boolean).join(' ')} aria-label={own ? 'Your seat' : `Seat ${player.seat + 1}: ${player.nickname}`}>
      {marks.length > 0 && <div className="marks">
        {marks.map(([short, name]) => (
          <span key={short} className={`mark${short === 'D' ? ' dealer' : ''}`} role="img" aria-label={name} title={name}>{short}</span>
        ))}
      </div>}
      <div className="seat-name"><strong title={player.nickname}>{player.nickname}</strong>{acting && !own && <Clock view={view} />}</div>
      {status && chipsShown === 0 ? <div className="seat-status">{status}</div>
        : <div className={`seat-stack${stack.length > 9 ? ' full-row' : stack.length > 6 ? ' long' : stack.length > 5 ? ' snug' : ''}`}>{stack}</div>}
      <div className="seat-cards">
        {showCards && (
          <div className="cards" role="group" aria-label={current.cards.length ? 'Hole cards' : 'Hidden hole cards'}>
            {current.cards.length ? current.cards.map((card, index) => (
              <Card key={card} card={card} reveal={turnOver ? { delay: index * 90 } : undefined} />
            )) : <><Card hidden /><Card hidden /></>}
          </div>
        )}
        {current?.folded && !own && <span className="seat-folded">Folded</span>}
      </div>
      {status && chipsShown > 0 && <div className="seat-status extra">{status}</div>}
      {ownHand && <div className="seat-hand"><span className="visually-hidden">Your hand: </span>{ownHand}</div>}
      {current && current.streetBet > 0 && <div className="wager"><span className="visually-hidden">Bet </span>{chips(current.streetBet, precision)}</div>}
      {won > 0 && <div className={`wager won${winnings.length > 6 ? ' long' : ''}`}><span className="visually-hidden">Won </span>+{winnings}</div>}
    </section>
  );
}

const streetNames: Record<Hand['street'], string> = {
  preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', complete: 'Complete',
};

type RabbitHunt = (handId: string) => Promise<string[] | null>;

/** The cards a folded hand never reached. Tapping them turns them over for this player only. */
function UndealtCards({ hand, onShow, cards }: { hand: Hand; onShow: () => void; cards: string[] | null }) {
  const missing = 5 - hand.board.length;
  if (!cards) {
    return (
      <button type="button" className="rabbit" aria-label="Rabbit hunt: show the cards that would have come" onClick={onShow}>
        {Array.from({ length: missing }, (_, index) => <Card key={index} hidden />)}
      </button>
    );
  }
  return (
    <span className="rabbit shown" role="group" aria-label="Cards that would have come">
      {cards.map((card, index) => {
        const position = hand.board.length + index;
        // The flop turns together, then a beat for each later street.
        const delay = position < 3 ? index * 90 : (position - Math.max(2, hand.board.length - 1)) * 380;
        return <Card key={card} card={card} reveal={{ delay }} />;
      })}
    </span>
  );
}

function Board({ view, precision, reveal, rabbitHunt }: { view: SeatedView; precision: number; reveal: Reveal; rabbitHunt: RabbitHunt }) {
  const { hand, lastTimeout } = view;
  const name = (id: string) => playerName(view, id);
  const [hunted, setHunted] = useState<{ handId: string; cards: string[] } | null>(null);
  const huntable = hand?.street === 'complete' && hand.board.length < 5;
  const undealt = huntable && hunted?.handId === hand.id ? hunted.cards : null;

  async function show(handId: string) {
    const cards = await rabbitHunt(handId);
    if (cards) setHunted({ handId, cards });
  }

  const pot = hand?.pots.reduce((total, entry) => total + entry.amount, 0) ?? 0;
  const { shared, boards } = extraBoards(hand);
  const runs = hand?.runout?.runs ?? [];
  // Hands are named only for a showdown on one board; each board of a run-out has its own.
  const shownHand = (id: string) => {
    const cards = hand?.showdown && boards.length === 0 ? hand.players.find((player) => player.id === id)?.cards : undefined;
    return cards?.length === 2 && hand!.board.length === 5 ? withHand([...cards, ...hand!.board]) : null;
  };

  return (
    <div className="board">
      <div className="board-head">
        <p className="board-street">{hand ? `Hand ${view.handNumber} · ${streetNames[hand.street]}` : 'Waiting to deal'}</p>
        <p className="pot"><span>Pot</span> {chips(pot, precision)}</p>
      </div>
      {hand && boards.length > 0 ? (
        <div className={`runs runs-${boards.length + 1}`} role="group" aria-label="Community cards">
          {[hand.board, ...boards].map((board, run) => {
            const winners = [...new Set(runs[run]?.pots.flatMap((pot) => pot.winners) ?? [])].map(name).join(', ');
            return (
            <div key={run} className="cards run" role="group" aria-label={`Board ${run + 1}`}>
              <span className="run-number" aria-hidden="true">{run + 1}</span>
              {board.map((card, index) => {
                const delay = run === 0 ? reveal.board[index] : reveal.runs[run - 1]?.[index];
                return (
                  <span key={index} className={`board-slot${run > 0 && index < shared ? ' shared' : ''}`}>
                    <Card />
                    <Card key={card} card={card} reveal={delay === undefined ? undefined : { delay, dealt: true }} />
                  </span>
                );
              })}
              {!reveal.hidingResult && <span className="run-winner" title={winners}><span className="visually-hidden">Won by </span>{winners}</span>}
            </div>
            );
          })}
        </div>
      ) : <div className="cards" role="group" aria-label="Community cards">
        {Array.from({ length: huntable ? hand.board.length : 5 }, (_, index) => {
          const card = hand?.board[index];
          const delay = reveal.board[index];
          return (
            <span key={index} className="board-slot">
              <Card />
              {card && <Card key={card} card={card} reveal={delay === undefined ? undefined : { delay, dealt: true }} />}
            </span>
          );
        })}
        {huntable && <UndealtCards key={hand.id} hand={hand} cards={undealt} onShow={() => void show(hand.id)} />}
      </div>}
      <div className={`outcome${hand?.actor ? ' turn-note' : ''}`} aria-live="polite">
        {hand?.actor && (hand.actor === view.viewerId ? 'Your turn' : `${name(hand.actor)} to act`)}
        {hand?.street === 'complete' && !reveal.hidingResult && Object.entries(hand.payouts).map(([id, amount]) => (
          <div key={id}>{name(id)} wins {chips(amount, precision)}{shownHand(id) && <span className="outcome-hand"> with {shownHand(id)}</span>}</div>
        ))}
        {!reveal.hidingResult && Object.entries(view.bounty.result?.collected ?? {}).map(([id, amount]) => (
          <div key={`bounty-${id}`}>{name(id)} collects {chips(amount, precision)} for 7-2</div>
        ))}
      </div>
      {huntable && <p className="board-note" role="status">{undealt ? 'Rabbit hunt · Only you see these' : 'Tap the cards to rabbit hunt'}</p>}
      {lastTimeout && <p className="board-note" role="status">
        {name(lastTimeout.playerId)} ran out of time and {lastTimeout.action === 'check' ? 'checked' : 'folded'}.
      </p>}
      {hand?.showdown && !reveal.hidingResult && hand.pots.length > 1 && (
        <ul className="board-note">
          {hand.pots.map(({ amount, winners }, index) => (
            <li key={index}>
              {index === 0 ? 'Main pot' : `Side pot ${index}`} · {chips(amount, precision)} · {winners.map(name).join(', ')}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Table({ view, precision, reveal, rabbitHunt, empty }: {
  view: SeatedView; precision: number; reveal: Reveal; rabbitHunt: RabbitHunt; empty: ReactNode;
}) {
  const own = view.players.find((player) => player.id === view.viewerId);
  const opponents = clockwise(view.players, own?.seat ?? 8).filter((player) => player !== own);

  return (
    <section className={`table seats-${opponents.length}`} aria-label="Poker table">
      {opponents.map((player, index) => (
        <Seat key={player.id} player={player} view={view} precision={precision} slot={slots[opponents.length]![index]!} reveal={reveal} />
      ))}
      {opponents.length === 0 && !view.hand ? <div className="board">{empty}</div> : <Board view={view} precision={precision} reveal={reveal} rabbitHunt={rabbitHunt} />}
      {own && <Seat player={own} view={view} precision={precision} slot="bottom" reveal={reveal} />}
    </section>
  );
}
