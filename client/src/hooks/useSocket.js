import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || "http://localhost:5000";

/**
 * One Socket.IO connection, shared by every consumer.
 *
 * Module-scoped and reference-counted rather than one socket per hook call. Phase
 * 1 had a single consumer (the chat page) so per-consumer connections were
 * invisible; P2-07 added a notification bell that lives in the page shell on every
 * route, and without sharing, each page would hold two sockets open for the same
 * user — doubling the server's connection count for no benefit and delivering
 * every notification twice.
 */
let sharedSocket = null;
let consumers = 0;

const acquire = (token) => {
  if (!sharedSocket) {
    sharedSocket = io(SOCKET_URL, {
      auth: { token },
      transports: ["websocket", "polling"],
      reconnectionAttempts: 5,
    });
  }
  consumers += 1;
  return sharedSocket;
};

const release = () => {
  consumers = Math.max(0, consumers - 1);
  if (consumers === 0 && sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
};

/**
 * @param isAuthenticated Pass `false` to tear the connection down on logout.
 *   Defaults to true so a component that only listens does not have to thread the
 *   auth flag through — it is mounted inside a protected route either way.
 */
export const useSocket = (isAuthenticated = true) => {
  const socketRef = useRef(null);
  // Also held in state, so a consumer can depend on the socket in an effect and
  // re-run when it actually appears. A ref alone never triggers that.
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) {
      if (socketRef.current) {
        socketRef.current = null;
        setSocket(null);
        setIsConnected(false);
        release();
      }
      return undefined;
    }

    const token = localStorage.getItem("accessToken");
    if (!token) return undefined;

    const active = acquire(token);
    socketRef.current = active;
    setSocket(active);
    // A shared socket may already be connected by the time a second consumer
    // mounts, and in that case no further "connect" event is coming.
    setIsConnected(active.connected);

    const onConnect = () => setIsConnected(true);
    const onDisconnect = () => setIsConnected(false);
    const onError = (err) => console.error("WebSocket connection error:", err.message);

    active.on("connect", onConnect);
    active.on("disconnect", onDisconnect);
    active.on("connect_error", onError);

    return () => {
      active.off("connect", onConnect);
      active.off("disconnect", onDisconnect);
      active.off("connect_error", onError);
      socketRef.current = null;
      release();
    };
  }, [isAuthenticated]);

  const emit = (event, payload) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit(event, payload);
    }
  };

  const joinChannel = (channelId) => emit("join_channel", channelId);
  const leaveChannel = (channelId) => emit("leave_channel", channelId);
  const sendMessage = (channelId, content) => emit("send_message", { channelId, content });
  const sendTypingStart = (channelId) => emit("typing_start", channelId);
  const sendTypingStop = (channelId) => emit("typing_stop", channelId);

  const on = (event, callback) => socketRef.current?.on(event, callback);
  const off = (event, callback) => socketRef.current?.off(event, callback);

  return {
    socket,
    isConnected,
    joinChannel,
    leaveChannel,
    sendMessage,
    sendTypingStart,
    sendTypingStop,
    on,
    off,
  };
};

export default useSocket;
