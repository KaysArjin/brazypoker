import { RoomForm, Shell } from './entry';
import { PokerRoom } from './room';

export function App() {
  const roomId = window.location.pathname.match(/^\/room\/([0-9a-f]{24})\/?$/)?.[1];
  return roomId ? <PokerRoom roomId={roomId} /> : <Shell><RoomForm /></Shell>;
}
