import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from './api';

let socket: Socket | null = null;

/**
 * Single shared Socket.IO connection.
 * The access token is read lazily on (re)connect so token rotation does not
 * require tearing down the socket.
 */
export function getSocket(): Socket {
  if (!socket) {
    socket = io({
      autoConnect: false,
      transports: ['websocket', 'polling'],
      auth: (cb) => cb({ token: getAccessToken() }),
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 6000,
    });

    socket.on('connect_error', async (error) => {
      if (!/Session expired|Authentication required/i.test(error.message)) return;
      const refreshed = await refreshSession();
      if (refreshed && socket) {
        socket.auth = { token: refreshed.accessToken };
        socket.connect();
      }
    });
  }
  return socket;
}

export function connectSocket(): Socket {
  const instance = getSocket();
  if (!instance.connected) instance.connect();
  return instance;
}

export function disconnectSocket() {
  if (socket?.connected) socket.disconnect();
}

export function reconnectSocket() {
  const instance = getSocket();
  instance.auth = { token: getAccessToken() };
  if (instance.connected) instance.disconnect();
  instance.connect();
}
