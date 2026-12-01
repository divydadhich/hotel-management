import { createContext, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useSelector } from 'react-redux';
import { SOCKET_URL } from '../utils/constants';
import api from '../services/api';

const SocketContext = createContext(null);

export function SocketProvider({ children }) {
  const signedIn = useSelector(state => state.auth.isAuthenticated);
  const [connection, setConnection] = useState({ socket: null, connected: false });

  useEffect(() => {
    if (!signedIn) return;
    let closed = false;
    let timer;
    const socket = io(SOCKET_URL, { withCredentials: true, autoConnect: false });
    function reconnect() {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (closed || socket.connected) return;
        try {
          await api.get('/auth/me');
          if (!closed) socket.connect();
        } catch { if (!closed) reconnect(); }
      }, 2500);
    }
    socket.on('connect', () => setConnection({ socket, connected: true }));
    socket.on('disconnect', reason => {
      setConnection({ socket, connected: false });
      if (reason === 'io server disconnect') reconnect();
    });
    socket.on('connect_error', () => { if (!socket.active) reconnect(); });
    socket.connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.disconnect();
      setConnection({ socket: null, connected: false });
    };
  }, [signedIn]);

  return <SocketContext.Provider value={connection}>{children}</SocketContext.Provider>;
}

export const useSocketContext = () => useContext(SocketContext);
export default SocketContext;