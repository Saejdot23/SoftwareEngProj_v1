import React, { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import useSocket from "../hooks/useSocket";
import channelService from "../services/channel.service";
import messageService from "../services/message.service";

// Optimized sub-components
import ChannelSidebar from "../components/ChannelSidebar";
import MessageList from "../components/MessageList";
import MessageInput from "../components/MessageInput";
import ItemPostPanel from "../components/ItemPostPanel";

import { Hash, User as UserIcon } from "lucide-react";

export const Dashboard = () => {
  const { user, logout, isAuthenticated } = useAuth();
  const { channelId } = useParams();
  const navigate = useNavigate();

  // Socket helper singleton reference hook
  const socketHelper = useSocket(isAuthenticated);

  // States
  const [channels, setChannels] = useState([]);
  const [currentChannel, setCurrentChannel] = useState(null);
  const [messages, setMessages] = useState([]);
  const [typingUsers, setTypingUsers] = useState([]);
  
  // Pagination & Loading States
  //
  // A cursor, not a page number (P3-01): `cursor` is the id to ask for the next
  // older batch, and `hasMore` is whether one exists. Held in state rather than
  // derived, because the server is the only thing that knows.
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState("");

  // Load Channels List on mount
  useEffect(() => {
    const fetchChannels = async () => {
      try {
        const data = await channelService.getChannels();
        if (data.success && data.channels) {
          setChannels(data.channels);
          
          // Redirect to default general channel if URL is empty
          if (!channelId && data.channels.length > 0) {
            const general = data.channels.find((c) => c.slug === "general") || data.channels[0];
            navigate(`/channels/${general._id}`);
          }
        }
      } catch (err) {
        setError("Failed to load channels. Server may be offline.");
        console.error(err);
      }
    };
    fetchChannels();
  }, [channelId, navigate]);

  // Handle Channel Switch
  useEffect(() => {
    if (!channelId) return;

    // Load channel info
    const fetchChannelInfo = async () => {
      try {
        const data = await channelService.getChannel(channelId);
        if (data.success) {
          setCurrentChannel(data.channel);
        }
      } catch (err) {
        console.error("Error loading channel info", err);
      }
    };
    fetchChannelInfo();

    // Load the newest batch of history
    const fetchMessages = async () => {
      setLoadingMessages(true);
      setError("");
      try {
        const data = await messageService.getMessages(channelId, { limit: 30 });
        if (data.success) {
          setMessages(data.messages);
          setCursor(data.nextBefore);
          setHasMore(data.hasMore);
        }
      } catch (err) {
        setError("Could not load message history.");
        console.error(err);
      } finally {
        setLoadingMessages(false);
      }
    };
    fetchMessages();

    // Socket Room attachment
    socketHelper.joinChannel(channelId);
    setTypingUsers([]);

    return () => {
      socketHelper.leaveChannel(channelId);
    };
  }, [channelId, socketHelper.isConnected]);

  // Socket Subscriptions
  useEffect(() => {
    if (!socketHelper.isConnected) return;

    const handleNewMessage = (message) => {
      if (message.channelId === channelId) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === message._id)) return prev;
          return [...prev, message];
        });
      }
    };

    const handleTypingStart = ({ channelId: incomingChannelId, userId, name }) => {
      if (incomingChannelId === channelId && userId !== user?.id) {
        setTypingUsers((prev) => {
          if (prev.some((u) => u.userId === userId)) return prev;
          return [...prev, { userId, name }];
        });
      }
    };

    const handleTypingStop = ({ channelId: incomingChannelId, userId }) => {
      if (incomingChannelId === channelId) {
        setTypingUsers((prev) => prev.filter((u) => u.userId !== userId));
      }
    };

    socketHelper.on("new_message", handleNewMessage);
    socketHelper.on("typing_start", handleTypingStart);
    socketHelper.on("typing_stop", handleTypingStop);

    return () => {
      socketHelper.off("new_message", handleNewMessage);
      socketHelper.off("typing_start", handleTypingStart);
      socketHelper.off("typing_stop", handleTypingStop);
    };
  }, [socketHelper.isConnected, channelId, user]);

  // Memoized action callbacks
  const handleSelectChannel = useCallback((id) => {
    navigate(`/channels/${id}`);
  }, [navigate]);

  const handleLogout = useCallback(() => {
    logout();
    navigate("/login");
  }, [logout, navigate]);

  const handleLoadOlderMessages = useCallback(async () => {
    if (!hasMore || !cursor || loadingOlder) return;

    setLoadingOlder(true);
    try {
      const data = await messageService.getMessages(channelId, { limit: 30, before: cursor });
      if (data.success && data.messages) {
        // Older messages prepend. Deduplicated by id because a cursor batch and a
        // live socket message can overlap if one arrives mid-request.
        setMessages((prev) => {
          const known = new Set(prev.map((m) => m._id));
          return [...data.messages.filter((m) => !known.has(m._id)), ...prev];
        });
        setCursor(data.nextBefore);
        setHasMore(data.hasMore);
      }
    } catch (err) {
      console.error("Failed to load older messages", err);
    } finally {
      setLoadingOlder(false);
    }
  }, [channelId, cursor, hasMore, loadingOlder]);

  const handleSendMessage = useCallback((text) => {
    socketHelper.sendMessage(channelId, text);
  }, [channelId, socketHelper]);

  const handleTypingStart = useCallback(() => {
    socketHelper.sendTypingStart(channelId);
  }, [channelId, socketHelper]);

  const handleTypingStop = useCallback(() => {
    socketHelper.sendTypingStop(channelId);
  }, [channelId, socketHelper]);

  return (
    <div className="flex h-screen w-screen bg-dark-950 overflow-hidden text-dark-50">
      {/* Sidebar (Memoized) */}
      <ChannelSidebar
        channels={channels}
        activeChannelId={channelId}
        user={user}
        onSelectChannel={handleSelectChannel}
        onLogout={handleLogout}
      />

      {/* Main chat window */}
      <main className="flex-1 flex flex-col min-w-0 bg-dark-950/40 relative">
        <header className="h-16 border-b border-dark-800 px-6 flex items-center justify-between shrink-0 glass-panel bg-dark-950/70 z-10">
          {currentChannel ? (
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Hash className="w-5 h-5 text-brand-400" />
                <h2 className="font-bold text-white text-base leading-none">{currentChannel.name}</h2>
              </div>
              <p className="text-xs text-dark-400 font-medium truncate mt-1">
                {currentChannel.description}
              </p>
            </div>
          ) : (
            <div>
              <h2 className="font-bold text-white text-base">Select a Channel</h2>
            </div>
          )}

          <div>
            <Link
              to="/profile"
              className="px-4 py-2 border border-dark-800 bg-dark-900/50 hover:bg-dark-800 text-dark-300 hover:text-white rounded-xl text-xs font-semibold flex items-center gap-2 transition-all active:scale-[0.98]"
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>Campus Profile</span>
            </Link>
          </div>
        </header>

        {/* Message Log Area (Memoized) */}
        <MessageList
          messages={messages}
          currentUserId={user?.id}
          currentChannelName={currentChannel?.name || ""}
          loadingMessages={loadingMessages}
          loadingOlder={loadingOlder}
          hasMore={hasMore}
          onLoadOlder={handleLoadOlderMessages}
          error={error}
        />

        {/* Message Input Box (Isolated State) */}
        <MessageInput
          currentChannelName={currentChannel?.name || ""}
          onSendMessage={handleSendMessage}
          onTypingStart={handleTypingStart}
          onTypingStop={handleTypingStop}
          typingUsers={typingUsers}
        />
      </main>

      {/*
        Lending / borrowing / lost / found channels carry structured item posts
        alongside the chat. `itemKind` on the channel decides — see
        docs/STATES.md §3.
      */}
      {currentChannel?.itemKind && (
        <ItemPostPanel
          channel={currentChannel}
          currentUserId={user?.id}
          isAdmin={user?.role === "ADMIN"}
        />
      )}
    </div>
  );
};

export default Dashboard;
