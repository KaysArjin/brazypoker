import { useEffect, useState, type ReactNode } from 'react';
import type { RoomOperation } from '@brazypoker/protocol';
import { Betting } from './betting';
import { chips } from './chips';
import { HostRequests, Invite, SeatOptions, SeatPrompt, SessionOptions } from './controls';
import { RoomForm, Shell } from './entry';
import { HandHistory } from './hand-history';
import { Icon, type IconName } from './icons';
import { Ledger } from './ledger';
import { Panel } from './panel';
import { useReveal } from './reveal';
import { useRoom } from './room-connection';
import { SettingsForm } from './settings';
import { playerName, Table, type SeatedView } from './table';
import { TurnClock } from './turn-clock';

type PanelName = 'invite' | 'ledger' | 'history' | 'options';

const panelTitles: Record<PanelName, string> = {
  invite: 'Invites and requests', ledger: 'Session ledger', history: 'Hand history', options: 'Table options',
};

const showWindowMs = 5000;
// The server gives players this long to choose how many boards to deal.
const runChoiceSeconds = 10;
const runNames = ['Once', 'Twice', 'Three times'];

/** Gives a winner whose opponents folded time to show a 7-2 before the host deals and ends the chance. */
function useShowWindow(handId: string | null): boolean {
  const [closed, setClosed] = useState<string | null>(null);
  useEffect(() => {
    if (!handId) return;
    const timer = window.setTimeout(() => setClosed(handId), showWindowMs);
    return () => window.clearTimeout(timer);
  }, [handId]);
  return handId !== null && closed !== handId;
}

function NextHand({ remainingMs }: { remainingMs: number }) {
  const [seconds, setSeconds] = useState(() => Math.ceil(remainingMs / 1000));
  useEffect(() => {
    const end = performance.now() + remainingMs;
    const update = () => setSeconds(Math.max(0, Math.ceil((end - performance.now()) / 1000)));
    update();
    const interval = window.setInterval(update, 200);
    return () => window.clearInterval(interval);
  }, [remainingMs]);
  return <span role="timer" className="next-hand">{seconds > 0 ? `Next hand in ${seconds}` : 'Dealing'}</span>;
}

function runChoiceMessage(view: SeatedView, waiting: string[], choice: number | null): ReactNode {
  const { hand, clock } = view;
  const timer = clock.remainingMs !== null && <TurnClock key={`${hand?.id}:${clock.deadline}`}
    remainingMs={clock.remainingMs} turnSeconds={runChoiceSeconds} paused={clock.paused} />;
  if (waiting.includes(view.viewerId)) return <>Run it how many times? {timer}</>;
  const others = waiting.map((id) => playerName(view, id)).join(', ');
  return <>{choice !== null && `You chose ${runNames[choice - 1]!.toLowerCase()}. `}Waiting for {others} to choose {timer}</>;
}

function dockMessage(view: SeatedView, betweenHands: boolean, holdingDeal: boolean): ReactNode {
  const own = view.players.find((player) => player.id === view.viewerId);
  const runout = view.hand?.runout;
  if (!betweenHands && runout && runout.count === null) return runChoiceMessage(view, runout.waiting, runout.choice);
  if (own?.status === 'leaving') return 'Your seat will be released after this hand.';
  if (own?.buyInRequested) return 'Buy-in pending. Waiting for the host.';
  if (!own) return view.canTakeSeat ? 'You are watching.' : 'Waiting for an open seat.';
  if (!betweenHands) return view.hand?.actor ? `Waiting for ${playerName(view, view.hand.actor)}` : 'Hand in progress';
  if (view.bounty.claim !== null) return 'Show your 7-2 to collect the bounty.';
  if (own.status === 'needs-chips') return 'Buy in to play the next hand.';
  if (view.clock.paused) return 'Table paused.';
  if (view.nextDealMs !== null) return <NextHand remainingMs={view.nextDealMs} />;
  if (holdingDeal && view.canDeal) return 'Giving the winner time to show.';
  if (view.isHost) return view.canDeal ? 'Ready to deal.' : 'Two players need chips and must be ready to play.';
  // Only the host's view says whether a deal is possible.
  return 'Waiting for the host to deal.';
}

export function PokerRoom({ roomId }: { roomId: string }) {
  const { view, connection, busy, error, send, loadHistory, rabbitHunt } = useRoom(roomId);
  const [wholeChips, setWholeChips] = useState(() => localStorage.getItem('brazy-chip-display') === 'whole');
  const [panel, setPanel] = useState<PanelName | null>(null);
  const admitted = view?.status === 'admitted' ? view : null;
  const ended = admitted?.ended ?? false;
  const runout = admitted?.hand?.street !== 'complete' ? admitted?.hand?.runout : null;
  const choosing = runout?.count === null && runout.waiting.includes(admitted!.viewerId) ? runout : null;
  const yourTurn = admitted?.hand != null && (admitted.hand.actor === admitted.viewerId || choosing !== null);

  const reveal = useReveal(admitted ? admitted.hand : undefined, admitted?.bounty.result != null);

  // Every hand won by folds gets the same pause, so it says nothing about the winner's cards.
  const lastHand = admitted?.isHost && admitted.bounty.amount > 0 && !admitted.bounty.result ? admitted.hand : null;
  const winnerMayShow = lastHand?.street === 'complete' && !lastHand.showdown && !(admitted!.viewerId in lastHand.payouts);
  const holdingDeal = useShowWindow(winnerMayShow ? lastHand.id : null);

  useEffect(() => { if (ended) setPanel('ledger'); }, [ended]);
  useEffect(() => {
    document.title = yourTurn ? 'Your turn · Brazy Poker' : 'Brazy Poker';
    // A full table can be taller than a small phone. Bring the player's cards above the dock before they act.
    if (yourTurn) document.querySelector('.seat.own')?.scrollIntoView({ block: 'nearest' });
  }, [yourTurn]);

  if (connection === 'missing') return <Shell><p role="status">This room is unavailable. <a href="/">Create a room</a></p></Shell>;
  if (connection === 'join' || connection === 'declined') return <Shell><RoomForm roomId={roomId} declined={connection === 'declined'} /></Shell>;
  if (!view) return <Shell><p role="status">{connection === 'connecting' ? 'Connecting to room…' : 'Trying to connect…'}</p></Shell>;
  const disconnected = connection !== 'connected';
  if (view.status === 'pending') return <Shell><p role="status">{disconnected ? 'Reconnecting…' : 'Waiting for host approval.'}</p></Shell>;
  if (view.status === 'closed') return <Shell><p role="status">This session has ended. <a href="/">Create a room</a></p></Shell>;

  const { hand, settings } = view;
  const precision = wholeChips ? 0 : settings.precision;
  const disabled = busy || disconnected;
  const betweenHands = !hand || hand.street === 'complete';
  const hosting = view.isHost && !ended;
  const controls = { view, precision, disabled, betweenHands, send: (operation: RoomOperation) => void send(operation) };
  const requests = view.joinRequests.length + view.buyInRequests.length;
  const firstRequest = view.joinRequests[0] ?? view.buyInRequests[0];
  const { paused, recovered, turnSeconds } = view.clock;
  const stakes = !betweenHands && hand ? hand : settings;
  const pendingStakes = !betweenHands && hand && (
    hand.smallBlind !== settings.smallBlind || hand.bigBlind !== settings.bigBlind || hand.ante !== settings.ante
  );
  const { bounty } = view;
  const pendingBounty = !betweenHands && bounty.amount !== settings.sevenDeuceBounty;
  const pendingTimer = !betweenHands && turnSeconds !== settings.turnSeconds;
  const inHand = !betweenHands && hand?.players.some((player) => player.id === view.viewerId && !player.folded);

  const tools: { name: PanelName; label: string; icon: IconName }[] = [
    { name: 'ledger', label: 'Ledger', icon: 'ledger' },
    { name: 'history', label: 'Hands', icon: 'history' },
  ];
  if (hosting) tools.unshift({ name: 'invite', label: 'Invite', icon: 'invite' });
  if (!ended || settings.precision > 0) tools.push({ name: 'options', label: 'Options', icon: 'options' });
  const openPanel = panel && tools.some(({ name }) => name === panel) ? panel : null;

  return (
    <div className={`room${openPanel ? ' with-panel' : ''}`}>
      <header className="topbar">
        <div className="topbar-title">
          <h1><a href="/" translate="no">Brazy Poker</a></h1>
          <p className="muted">
            <span className="wide-only">No-limit Hold’em · Blinds </span>{chips(stakes.smallBlind, precision)}/{chips(stakes.bigBlind, precision)}
            {stakes.ante > 0 && ` · Ante ${chips(stakes.ante, precision)}`}
            {bounty.amount > 0 && <> · 7-2<span className="wide-only"> bounty</span>: {chips(bounty.amount, precision)}</>} · {view.players.length}/{view.seatLimit} seats
          </p>
        </div>
        <nav aria-label="Room">
          {tools.map(({ name, label, icon }) => (
            <button key={name} type="button" className="tool" aria-expanded={openPanel === name}
              aria-label={name === 'invite' && requests > 0 ? `${label}, ${requests} waiting` : label}
              onClick={() => setPanel(openPanel === name ? null : name)}>
              <Icon name={icon} /><span className="wide-only">{label}</span>
              {name === 'invite' && requests > 0 && <span className="badge">{requests}</span>}
            </button>
          ))}
        </nav>
      </header>

      <div className="notices">
        {disconnected && <p role="status" className="notice">Reconnecting to the room…</p>}
        {ended && <p role="status" className="notice">Session ended. <a href="/">Create a room</a></p>}
        {paused && !ended && <div className="notice">
          <p role="status">{recovered ? 'Hand recovered. Waiting for the host to resume.' : 'Table paused.'}</p>
          {hosting && <button disabled={disabled} onClick={() => controls.send({ type: 'resume' })}>Resume table</button>}
        </div>}
        {hosting && firstRequest && openPanel !== 'invite' && <div className="notice">
          <p role="status">{requests === 1
            ? `${firstRequest.nickname} requested ${view.joinRequests.length ? 'a seat' : 'a buy-in'}.`
            : `${requests} requests are waiting.`}</p>
          <button className="secondary" onClick={() => setPanel('invite')}>Review</button>
        </div>}
        {(pendingStakes || pendingBounty || pendingTimer) && <p className="notice">
          Next hand{pendingStakes && ` · Blinds ${chips(settings.smallBlind, precision)}/${chips(settings.bigBlind, precision)} · Ante ${chips(settings.ante, precision)}`}
          {pendingBounty && ` · 7-2 bounty ${settings.sevenDeuceBounty > 0 ? chips(settings.sevenDeuceBounty, precision) : 'off'}`}
          {pendingTimer && ` · Timer ${settings.turnSeconds > 0 ? `${settings.turnSeconds}s per turn` : 'off'}`}
        </p>}
      </div>

      <main>
        <Table view={view} precision={precision} reveal={reveal} rabbitHunt={rabbitHunt} empty={hosting ? <Invite /> : <p className="muted">Waiting for players</p>} />
      </main>

      {!ended && <section className={`dock${inHand || reveal.hidingResult ? ' in-hand' : ''}`} aria-label="Controls">
        {error && <p className="error" role="alert">{error}</p>}
        {yourTurn && hand && !choosing ? (
          <Betting key={`${hand.id}:${hand.version}:${precision}`} view={view} hand={hand} precision={precision} disabled={disabled || paused} send={controls.send} />
        ) : (
          <div className="dock-row">
            <p>{reveal.hidingResult ? 'Showdown' : dockMessage(view, betweenHands, holdingDeal)}</p>
            <div className="button-row">
              {!reveal.hidingResult && <SeatPrompt {...controls} />}
              {choosing && hand && runNames.slice(0, choosing.limit).map((label, index) => (
                <button key={label} className={index === 0 ? 'secondary run-choice' : 'run-choice'} disabled={disabled || paused}
                  onClick={() => controls.send({ type: 'choose-runs', handId: hand.id, count: index + 1 })}>{label}</button>
              ))}
              {bounty.claim !== null && <button className="claim" disabled={disabled} onClick={() => controls.send({ type: 'claim-bounty' })}>Show 7-2 · Collect {chips(bounty.claim, precision)}</button>}
              {hosting && betweenHands && <button className={bounty.claim === null ? undefined : 'secondary'} disabled={disabled || !view.canDeal || holdingDeal} onClick={() => controls.send({ type: 'deal' })}>{view.nextDealMs !== null ? 'Deal now' : hand ? 'Deal next hand' : 'Deal hand'}</button>}
            </div>
          </div>
        )}
      </section>}

      {openPanel && <Panel key={openPanel} title={openPanel === 'ledger' && ended ? 'Final session ledger' : panelTitles[openPanel]} onClose={() => setPanel(null)}>
        {openPanel === 'invite' && <><HostRequests {...controls} /><Invite /></>}
        {openPanel === 'ledger' && <Ledger ledger={view.ledger} precision={precision} />}
        {openPanel === 'history' && <HandHistory key={bounty.result ? 'shown' : ''} history={view.history} viewerId={view.viewerId} precision={precision}
          connected={!disconnected} load={loadHistory} />}
        {openPanel === 'options' && <>
          {!ended && <SeatOptions {...controls} />}
          {hosting && <SessionOptions {...controls} />}
          {settings.precision > 0 && <div className="option-group">
            <label htmlFor="chip-display">Show amounts as</label>
            <select id="chip-display" name="chip-display" value={wholeChips ? 'whole' : 'decimal'} onChange={(event) => {
              const display = event.target.value;
              setWholeChips(display === 'whole');
              localStorage.setItem('brazy-chip-display', display);
            }}>
              <option value="decimal">Decimals</option>
              <option value="whole">Whole chips</option>
            </select>
          </div>}
          {hosting && <section className="option-group" aria-labelledby="stakes-options">
            <h3 id="stakes-options">Game settings</h3>
            <SettingsForm key={JSON.stringify(settings)} settings={settings} locked={view.denominationLocked} disabled={disabled} send={controls.send} />
          </section>}
        </>}
      </Panel>}
    </div>
  );
}
