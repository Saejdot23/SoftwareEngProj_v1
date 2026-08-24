import React, { useState, useRef, useEffect } from "react";
import { Send } from "lucide-react";

export const MessageInput = ({
  currentChannelName,
  onSendMessage,
  onTypingStart,
  onTypingStop,
  typingUsers = []
}) => {
  console.log("Rendering MessageInput [Isolated]");

  const [inputText, setInputText] = useState("");
  const typingTimeoutRef = useRef(null);
  const isTypingRef = useRef(false);

  // Clear typing state when channel changes
  useEffect(() => {
    setInputText("");
    isTypingRef.current = false;
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
  }, [currentChannelName]);

  const handleInputChange = (e) => {
    const value = e.target.value;
    setInputText(value);

    // Trigger typing start if we just started typing and value is not empty
    if (!isTypingRef.current && value.trim() !== "") {
      isTypingRef.current = true;
      onTypingStart();
    }

    // Debounce typing stop
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      isTypingRef.current = false;
      onTypingStop();
    }, 2500);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (inputText.trim() === "") return;

    // Trigger callback to send
    onSendMessage(inputText.trim());

    // Stop typing state
    if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingStop();
    }
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    setInputText("");
  };

  return (
    <div className="p-6 border-t border-dark-800 bg-dark-950/80 shrink-0">
      {/* Typing indicator bubble */}
      <div className="h-6 -mt-3 mb-1 px-1 text-xs text-dark-500 italic flex items-center gap-2">
        {typingUsers.length > 0 && (
          <>
            <div className="flex gap-0.5 items-center justify-center py-1">
              <span className="w-1 h-1 bg-dark-500 rounded-full animate-bounce [animation-delay:0.1s]"></span>
              <span className="w-1 h-1 bg-dark-500 rounded-full animate-bounce [animation-delay:0.2s]"></span>
              <span className="w-1 h-1 bg-dark-500 rounded-full animate-bounce [animation-delay:0.3s]"></span>
            </div>
            <span>
              {typingUsers.length === 1
                ? `${typingUsers[0].name} is typing...`
                : `${typingUsers.map((u) => u.name).join(", ")} are typing...`}
            </span>
          </>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-3">
        <input
          type="text"
          placeholder={`Send a message in #${currentChannelName || "channel"}...`}
          className="form-input py-3.5 bg-dark-900 border-dark-800 text-sm focus:border-brand-500 focus:ring-brand-500"
          value={inputText}
          onChange={handleInputChange}
          maxLength={2000}
          required
        />
        <button
          type="submit"
          disabled={inputText.trim() === ""}
          className="px-5.5 py-3.5 bg-brand-600 hover:bg-brand-500 text-white font-semibold rounded-xl transition-all duration-150 shadow-md shadow-brand-500/10 active:scale-95 disabled:opacity-50 disabled:pointer-events-none shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};

export default MessageInput;
