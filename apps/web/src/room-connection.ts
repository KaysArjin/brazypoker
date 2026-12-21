import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ClientEvents, RoomCommand, RoomOperation, RoomView, ServerEvents } from '@brazypoker/protocol';

type Connection = 'connecting' | 'connected' | 'reconnecting' | 'join' | 'missing' | 'declined';

export function useRoom(roomId: string) {
  const socketRef = useRef<Socket<ServerEvents, ClientEvents> | null>(null);
  const sending = useRef(false);
  const [view, setView] = useState<RoomView | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const socket: Socket<ServerEvents, ClientEvents> = io({ auth: { roomId }, autoConnect: false });
    socketRef.current = socket;
    socket.on('room:state', (snapshot) => {
      setView(snapshot);
      setConnection('connected');
    });
    socket.on('disconnect', () => setConnection('reconnecting'));
    socket.on('connect_error', (failure) => {
      if (failure.message === 'JOIN_REQUIRED') setConnection('join');
      else if (failure.message === 'ROOM_NOT_FOUND') setConnection('missing');
      else setConnection('reconnecting');
    });
    socket.on('room:declined', () => {
      socket.disconnect();
      setView(null);
      setConnection('declined');
    });
    socket.connect();

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [roomId]);

  async function send(operation: RoomOperation) {
    const socket = socketRef.current;
    if (!socket?.connected || connection !== 'connected' || view?.status !== 'admitted' || sending.current) return;
    const command: RoomCommand = {
      ...operation, requestId: crypto.randomUUID(), expectedVersion: view.version,
    };
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const attempt = () => socket.timeout(3500).emitWithAck('room:command', command);
      const result = await attempt().catch((failure: unknown) => {
        if (socket.connected) return attempt();
        throw failure;
      });
      if (!result.ok) setError(result.error);
    } catch {
      setError('Action could not be confirmed. Check the table before trying again.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const loadHistory = useCallback(async (before: number | null) => {
    const socket = socketRef.current;
    if (!socket?.connected) throw new Error('The table is reconnecting.');
    return socket.timeout(3500).emitWithAck('room:history', before);
  }, []);

  const rabbitHunt = useCallback(async (handId: string) => {
    const socket = socketRef.current;
    if (!socket?.connected) return null;
    const result = await socket.timeout(3500).emitWithAck('room:rabbit-hunt', handId).catch(() => null);
    return result?.ok ? result.cards : null;
  }, []);

  return { view, connection, busy, error, send, loadHistory, rabbitHunt };
}
