import React, { useRef, useEffect } from "react";
import { MessageSquare, ArrowUpCircle, AlertCircle, Clock } from "lucide-react";

const getUserInitials = (name) => {
  if (!name) return "?";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
};

const formatTime = (isoString) => {
  try {
    const date = new Date(isoString);
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

export const MessageList = React.memo(({
  messages,
  currentUserId,
  currentChannelName,
  loadingMessages,
  loadingOlder,
  hasMore,
  onLoadOlder,
  error
}) => {
  const scrollContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const prevScrollHeightRef = useRef(0);
  /** True until the first batch has been scrolled to the bottom for this channel. */
  const isFirstBatchRef = useRef(true);

  // Reset the first-batch flag whenever the channel changes, so switching channels
  // always lands at the newest message rather than wherever the last one was.
  useEffect(() => {
    isFirstBatchRef.current = true;
  }, [currentChannelName]);

  // Scroll to bottom on initial load or new message (if scrolled close to bottom)
  useEffect(() => {
    if (!loadingOlder && messages.length > 0) {
      const container = scrollContainerRef.current;
      if (container) {
        const isNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 400;
        const lastMessage = messages[messages.length - 1];
        const isOwnMessage = lastMessage?.senderId?._id === currentUserId;

        if (isOwnMessage || isNearBottom || isFirstBatchRef.current) {
          messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
          isFirstBatchRef.current = false;
        }
      }
    }
  }, [messages, loadingOlder, currentUserId]);

  // Adjust scroll position after loading older messages (prepending)
  useEffect(() => {
    if (loadingOlder && scrollContainerRef.current) {
      const container = scrollContainerRef.current;
      container.scrollTop = container.scrollHeight - prevScrollHeightRef.current;
    }
  }, [messages, loadingOlder]);

  const handleLoadOlder = () => {
    if (scrollContainerRef.current) {
      prevScrollHeightRef.current = scrollContainerRef.current.scrollHeight;
    }
    onLoadOlder();
  };

  if (loadingMessages) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-dark-950/20">
        <div className="w-8 h-8 border-2 border-brand-500/20 border-t-brand-500 rounded-full animate-spin"></div>
        <p className="text-xs text-dark-400 mt-2 font-medium">Loading history...</p>
      </div>
    );
  }

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center max-w-md mx-auto px-4 bg-dark-950/20">
        <div className="w-12 h-12 rounded-2xl bg-dark-900 border border-dark-800 flex items-center justify-center mb-4 text-dark-500">
          <MessageSquare className="w-6 h-6" />
        </div>
        <h3 className="font-bold text-white mb-1.5">Welcome to #{currentChannelName}!</h3>
        <p className="text-sm text-dark-400 leading-relaxed">
          This is the start of the #{currentChannelName} channel. Send a message to start the conversation.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={scrollContainerRef}
      className="flex-1 overflow-y-auto px-6 py-6 space-y-6 flex flex-col bg-dark-950/20"
    >
      {error && (
        <div className="mx-auto max-w-md p-4 bg-red-950/20 border border-red-900/30 rounded-2xl flex items-center gap-3 text-red-400 text-sm">
          <AlertCircle className="w-5 h-5" />
          <span>{error}</span>
        </div>
      )}

      {/* Cursor pagination control (P3-01) */}
      {hasMore && (
        <button
          onClick={handleLoadOlder}
          disabled={loadingOlder}
          className="mx-auto px-4 py-2 border border-dark-850 hover:border-dark-800 bg-dark-900/30 hover:bg-dark-900/60 rounded-full text-xs font-semibold text-brand-400 hover:text-brand-300 flex items-center gap-2 transition-all disabled:opacity-50 disabled:pointer-events-none"
        >
          <ArrowUpCircle className={`w-3.5 h-3.5 ${loadingOlder ? "animate-spin" : ""}`} />
          <span>{loadingOlder ? "Loading..." : "Load older messages"}</span>
        </button>
      )}

      {/* Message items */}
      {messages.map((msg) => {
        const isSelf = msg.senderId?._id === currentUserId;
        const senderName = msg.senderId?.name || "Student";
        const isSystemAdmin = msg.senderId?.role === "ADMIN";

        return (
          <div
            key={msg._id}
            className={`flex items-start gap-3 max-w-[85%] group animate-fade-in ${
              isSelf ? "self-end flex-row-reverse" : "self-start"
            }`}
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm text-white shrink-0 ${
                isSelf
                  ? "bg-gradient-to-br from-brand-500 to-brand-700"
                  : "bg-gradient-to-br from-dark-700 to-dark-800 border border-dark-700/60"
              }`}
              title={`${senderName}${msg.senderId?.branch ? ` (${msg.senderId.branch})` : ""}`}
            >
              {getUserInitials(senderName)}
            </div>

            <div className={`space-y-1.5 ${isSelf ? "text-right" : "text-left"}`}>
              {!isSelf && (
                <div className="flex items-baseline gap-2">
                  <span className="text-xs font-bold text-dark-100">{senderName}</span>
                  {/* `branch` since ADR-004 — this read the deprecated `department`,
                      which nothing writes, so it had been rendering empty. */}
                  {msg.senderId?.branch && (
                    <span className="text-[10px] text-dark-500 font-medium tracking-wide">
                      {msg.senderId.branch}
                      {msg.senderId.year ? ` • Yr ${msg.senderId.year}` : ""}
                    </span>
                  )}
                  {isSystemAdmin && (
                    <span className="bg-brand-500/10 border border-brand-500/20 text-brand-400 text-[8px] font-bold tracking-wider px-1 py-0.5 rounded uppercase">
                      Staff
                    </span>
                  )}
                </div>
              )}

              <div
                className={`px-4.5 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words ${
                  isSelf
                    ? "bg-brand-600 text-white rounded-tr-none shadow-md shadow-brand-500/5"
                    : "bg-dark-900/70 border border-dark-800/40 text-dark-100 rounded-tl-none"
                }`}
              >
                {msg.content}
              </div>

              <div className="flex items-center gap-1.5 justify-end text-[10px] text-dark-500">
                <Clock className="w-2.5 h-2.5" />
                <span>{formatTime(msg.createdAt)}</span>
              </div>
            </div>
          </div>
        );
      })}

      <div ref={messagesEndRef} />
    </div>
  );
});

MessageList.displayName = "MessageList";
export default MessageList;
